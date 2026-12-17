'use strict';

const path = require('node:path');

const { loadConfig } = require('./config');
const { startHttpServer } = require('./http-server');
const { startWebSocketServer } = require('./websocket-server');
const codeforces = require('./services/codeforces');
const { createEbookLibrary } = require('./services/ebooks');
const evaluator = require('./services/evaluator');
const { createKouhuService } = require('./services/kouhu');
const llm = require('./services/llm');
const luogu = require('./services/luogu');
const { createProblemImageCache } = require('./services/problem-images');
const { createStudyQuizService } = require('./services/study-quiz');
const { createTestGenerator } = require('./services/test-generator');
const { createTestStore } = require('./services/test-store');
const { createTranslator } = require('./services/translator');
const { createUpdateChecker } = require('./services/update-checker');
const { createVideoLibrary } = require('./services/videos');

async function startApplication(overrides = {}) {
  const config = loadConfig(overrides);
  const testStore = createTestStore(path.resolve(config.dataDir, 'testdata'));
  const testGenerator = createTestGenerator({ llmChat: llm.llmChat, testStore });
  const kouhu = overrides.kouhu || createKouhuService({ llmChat: llm.llmChat });
  const translator = overrides.translator || createTranslator({ llmChat: llm.llmChat });
  const updateChecker =
    overrides.updateChecker ||
    createUpdateChecker({
      currentVersion: config.version,
      repo: process.env.ATT_UPDATE_REPO || undefined,
    });
  const logger = overrides.logger || console;
  const imageCache = overrides.imageCache || createProblemImageCache({ dataDir: config.dataDir, logger });
  const ebookLibrary = overrides.ebookLibrary || createEbookLibrary({ dataDir: config.dataDir, logger });
  const videoLibrary = overrides.videoLibrary || createVideoLibrary({ dataDir: config.dataDir, logger });
  const studyQuiz = overrides.studyQuiz || createStudyQuizService({ llmChat: overrides.llmChat || llm.llmChat });
  evaluator.setTmpDirectory(config.tmpDir);

  const http = await startHttpServer({
    checkForUpdates: (checkOptions) => updateChecker.check(checkOptions),
    dataDir: config.dataDir,
    ebookLibrary,
    host: config.host,
    imageDirectory: imageCache.directory,
    port: config.httpPort,
    publicDir: config.publicDir,
    studyQuiz,
    version: config.version,
    videoLibrary,
  });

  let websocket;
  try {
    websocket = await startWebSocketServer({
      ...config,
      codeforces,
      evaluator,
      imageCache,
      httpPort: http.port,
      kouhu,
      llm,
      logger,
      luogu,
      port: config.wsPort,
      testGenerator,
      testStore,
      translator,
    });
  } catch (error) {
    await http.close();
    throw error;
  }

  const urls = {
    http: `http://${config.host}:${http.port}`,
    ws: `ws://${config.host}:${websocket.port}`,
  };
  let closed = false;

  return {
    config,
    urls,
    async close() {
      if (closed) return;
      closed = true;
      await Promise.all([http.close(), websocket.close()]);
    },
  };
}

module.exports = { startApplication };
