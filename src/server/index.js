#!/usr/bin/env node
'use strict';

const { startApplication } = require('./app');

async function main() {
  let application;
  try {
    application = await startApplication();
  } catch (error) {
    console.error('Algorithm Training Tool failed to start:', error);
    process.exitCode = 1;
    return;
  }

  console.log('Algorithm Training Tool is running');
  console.log(`  Web page: ${application.urls.http}`);
  console.log(`  WebSocket: ${application.urls.ws}`);
  console.log(`  Data directory: ${application.config.dataDir}`);
  console.log('Press Ctrl+C to stop.');

  let stopping = false;
  async function stop() {
    if (stopping) return;
    stopping = true;
    await application.close();
    process.exit(0);
  }
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

main();
