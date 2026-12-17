'use strict';

// 从自由文本中截取配对的 JSON 数组或对象，允许字符串内含括号、转义字符。
function sliceBalanced(text, start, open, close) {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (inString && c === '\\') {
      escaped = true;
      continue;
    }
    if (c === '"') {
      inString = !inString;
      continue;
    }
    if (inString) continue;
    if (c === open) depth++;
    if (c === close && --depth === 0) return text.slice(start, i + 1);
  }
  return null;
}

function sliceBalancedArray(text, start) {
  return sliceBalanced(text, start, '[', ']');
}

function sliceBalancedObject(text, start) {
  return sliceBalanced(text, start, '{', '}');
}

module.exports = { sliceBalanced, sliceBalancedArray, sliceBalancedObject };
