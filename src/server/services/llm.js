'use strict';

const http = require('node:http');
const https = require('node:https');

function normalizeLLMConfig(values = {}) {
    const provider = values.provider || (values.anthropic ? 'anthropic' : 'openai');
    const anthropic = provider === 'anthropic' || values.anthropic === true;
    const temperature = Number.parseFloat(values.temperature);
    return {
        provider,
        apiKey: String(values.apiKey ?? '').trim(),
        baseUrl: String(values.baseUrl ?? (anthropic ? 'https://api.anthropic.com' : 'https://api.openai.com/v1')).trim(),
        model: String(values.model ?? (anthropic ? '' : 'gpt-4o-mini')).trim(),
        temperature: temperature >= 0 && temperature <= 2 ? temperature : 0.7,
        anthropic,
    };
}

function getLLMConfig(requestConfig, socketConfig) {
    if (requestConfig && typeof requestConfig === 'object') return normalizeLLMConfig(requestConfig);
    if (socketConfig?.apiKey || socketConfig?.provider === 'custom') return socketConfig;
    return normalizeLLMConfig({
        provider: process.env.LLM_PROVIDER,
        apiKey: process.env.LLM_API_KEY,
        baseUrl: process.env.LLM_BASE_URL,
        model: process.env.LLM_MODEL,
        temperature: process.env.LLM_TEMPERATURE,
    });
}

function llmEndpoints(cfg) {
    if (!cfg.apiKey && cfg.provider !== 'custom') throw new Error('未配置 API Key，请在「设置 → LLM 接口」中填写');
    let base;
    try {
        base = new URL(cfg.baseUrl);
        if (!['http:', 'https:'].includes(base.protocol)) throw new Error();
    } catch {
        throw new Error('Base URL 无效，请填写 http:// 或 https:// 的接口地址');
    }
    const pathname = base.pathname.replace(/\/+$/, '');
    const endpoint = pathname.match(/\/(chat\/completions|responses|messages|models)$/i);
    let prefix = endpoint ? pathname.slice(0, endpoint.index) : pathname;
    if (cfg.anthropic && !endpoint && !prefix.endsWith('/v1')) prefix += '/v1';
    const prefixes = !cfg.anthropic && !prefix && !endpoint ? ['', '/v1'] : [prefix];
    function urls(resource) {
        return prefixes.map(pathPrefix => {
            const url = new URL(base);
            url.pathname = pathPrefix + '/' + resource;
            return url;
        });
    }
    const protocols = cfg.anthropic ? ['messages']
        : endpoint?.[1].toLowerCase() === 'responses' ? ['responses', 'chat/completions']
        : ['chat/completions', 'responses'];
    const headers = { 'Content-Type': 'application/json' };
    if (cfg.anthropic) {
        headers['x-api-key'] = cfg.apiKey;
        headers['anthropic-version'] = '2023-06-01';
    } else if (cfg.apiKey) {
        headers.Authorization = 'Bearer ' + cfg.apiKey;
    }
    return { urls, protocols, headers };
}

function llmRequest(method, url, headers, body, timeoutMs) {
    return new Promise((resolve, reject) => {
        const transport = url.protocol === 'https:' ? https : http;
        const payload = body === null ? null : JSON.stringify(body);
        const req = transport.request(url, {
            method,
            headers: payload ? { ...headers, 'Content-Length': Buffer.byteLength(payload) } : headers,
            signal: AbortSignal.timeout(timeoutMs),
        }, res => {
            let data = '';
            res.setEncoding('utf8');
            res.on('data', chunk => { data += chunk; });
            res.on('error', reject);
            res.on('end', () => resolve({ status: res.statusCode, data }));
        });
        req.on('error', err => reject(err.name === 'AbortError'
            ? new Error('模型接口请求超时') : err));
        req.end(payload);
    });
}

function llmFailure(cfg, response) {
    let parsed;
    try { parsed = JSON.parse(response.data); } catch {}
    const apiError = parsed?.error;
    const raw = apiError?.message || parsed?.message || (typeof apiError === 'string' ? apiError : response.data);
    const detail = cfg.apiKey ? String(raw).replaceAll(cfg.apiKey, '[已隐藏]') : String(raw);
    return {
        status: response.status,
        code: apiError?.code,
        param: apiError?.param,
        detail,
        error: new Error('HTTP ' + response.status + (detail ? ' · ' + detail.slice(0, 300) : '')),
    };
}

function canTryAnotherEndpoint(failure) {
    if (failure.status === 405 || failure.status === 501) return true;
    const modelMissing = failure.code === 'model_not_found' || /\bmodel\b.{0,80}(?:not found|does not exist|no access)/i.test(failure.detail);
    if (failure.status === 404) return !modelMissing;
    return failure.status === 400 && /(?:use|only supports?|unsupported endpoint).{0,60}(?:\bresponses\b|chat\/completions)/i.test(failure.detail);
}

// 将统一格式的消息块（text / image）转换为各协议需要的内容结构。
// 图片块：{ type: 'image', mime: 'image/jpeg', data: '<base64>' }
function convertMessageContent(protocol, content) {
    if (typeof content === 'string' || !Array.isArray(content)) return content;
    return content.map(block => {
        if (!block || typeof block !== 'object') return block;
        if (block.type === 'text') {
            return { type: protocol === 'responses' ? 'input_text' : 'text', text: String(block.text ?? '') };
        }
        if (block.type === 'image') {
            const mime = /^image\/(jpeg|png|webp)$/.test(String(block.mime || '')) ? block.mime : 'image/jpeg';
            const data = String(block.data || '');
            if (protocol === 'messages') {
                return { type: 'image', source: { type: 'base64', media_type: mime, data } };
            }
            const url = `data:${mime};base64,${data}`;
            if (protocol === 'responses') return { type: 'input_image', image_url: url };
            return { type: 'image_url', image_url: { url } };
        }
        return block;
    });
}

function convertMessages(protocol, messages) {
    return (messages || []).map(message => ({
        ...message,
        content: convertMessageContent(protocol, message?.content),
    }));
}

function buildChatBody(cfg, protocol, messages, maxTokens) {
    const body = { model: cfg.model, temperature: cfg.temperature };
    if (protocol === 'responses') return { ...body, input: messages, max_output_tokens: maxTokens };
    return { ...body, messages, max_tokens: maxTokens };
}

function compatibleChatBody(protocol, body, failure) {
    if (![400, 422].includes(failure.status)) return null;
    const updated = { ...body };
    let changed = false;
    if (protocol === 'chat/completions' && 'max_tokens' in updated && /\bmax_completion_tokens\b/i.test(failure.detail)) {
        updated.max_completion_tokens = updated.max_tokens;
        delete updated.max_tokens;
        changed = true;
    }
    const incompatibleTemperature = failure.param === 'temperature'
        || /\btemperature\b.{0,80}(?:not support|unsupported|only the default|unknown)/i.test(failure.detail)
        || /(?:unsupported|unknown).{0,40}\btemperature\b/i.test(failure.detail);
    if ('temperature' in updated && incompatibleTemperature) {
        delete updated.temperature;
        changed = true;
    }
    return changed ? updated : null;
}

function extractChatText(protocol, parsed) {
    let text = '';
    let stopReason;
    if (protocol === 'responses') {
        const blocks = (parsed.output || []).filter(item => item.type === 'message').flatMap(item => item.content || []);
        text = parsed.output_text || blocks.filter(block => block.type === 'output_text').map(block => block.text).join('');
        stopReason = parsed.incomplete_details?.reason || parsed.status;
        if (!text && blocks.some(block => block.type === 'refusal')) stopReason = 'refusal';
    } else if (protocol === 'messages') {
        text = (parsed.content || []).filter(block => block.type === 'text').map(block => block.text).join('');
        stopReason = parsed.stop_reason;
    } else {
        const choice = parsed.choices?.[0];
        const content = choice?.message?.content ?? choice?.text;
        text = Array.isArray(content) ? content.map(block => block?.text || '').join('') : content;
        stopReason = choice?.message?.refusal ? 'refusal' : choice?.finish_reason;
    }
    if (typeof text !== 'string' || !text.trim()) {
        throw new Error('模型未返回正文' + (stopReason ? '（' + stopReason + '）' : ''));
    }
    return { text, stopReason };
}

async function llmChat(cfg, messages, maxTokens) {
    if (!cfg.model) throw new Error('请填写模型 ID，可先在设置里拉取模型列表');
    const endpoints = llmEndpoints(cfg);
    let failure;
    for (const protocol of endpoints.protocols) {
        for (const url of endpoints.urls(protocol)) {
            let body = buildChatBody(cfg, protocol, convertMessages(protocol, messages), maxTokens);
            while (body) {
                const response = await llmRequest('POST', url, endpoints.headers, body, 90000);
                if (response.status >= 200 && response.status < 300) {
                    let parsed;
                    try { parsed = JSON.parse(response.data); } catch {
                        throw new Error('接口响应不是 JSON，请检查 Base URL');
                    }
                    if (!parsed || typeof parsed !== 'object') throw new Error('接口返回的 JSON 格式无效');
                    if (parsed.error) throw llmFailure(cfg, response).error;
                    return extractChatText(protocol, parsed);
                }
                failure = llmFailure(cfg, response);
                body = compatibleChatBody(protocol, body, failure);
            }
            if (!canTryAnotherEndpoint(failure)) throw failure.error;
        }
    }
    throw failure.error;
}

async function llmTest(cfg) {
    const startedAt = Date.now();
    const { text } = await llmChat(cfg, [{ role: 'user', content: '只回复两个字：连通' }], 512);
    return { text, latency: Date.now() - startedAt };
}

async function llmListModels(cfg) {
    const endpoints = llmEndpoints(cfg);
    let failure;
    for (const url of endpoints.urls('models')) {
        const response = await llmRequest('GET', url, endpoints.headers, null, 20000);
        if (response.status === 200) {
            let body;
            try { body = JSON.parse(response.data); } catch {
                throw new Error('模型列表响应不是 JSON，请检查 Base URL');
            }
            const models = body?.data ?? body?.models ?? body;
            if (!Array.isArray(models)) throw new Error('模型列表响应格式无效');
            return models.map(model => typeof model === 'string' ? model : { id: model?.id || model?.name })
                .filter(model => typeof model === 'string' ? model : model.id);
        }
        failure = llmFailure(cfg, response);
        if (!canTryAnotherEndpoint(failure)) break;
    }
    throw failure.error;
}

module.exports = {
  convertMessageContent,
  convertMessages,
  normalizeLLMConfig,
  getLLMConfig,
  llmEndpoints,
  llmChat,
  llmTest,
  llmListModels,
};
