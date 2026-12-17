'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');

const { parseError, parseCompilerOutput, parseRuntimeError } = require('../public/js/diagnostics');

function pick(list) {
  return list.map(({ line, column, endColumn, message, stage }) => ({ line, column, endColumn, message, stage }));
}

test('parses g++ errors with line, column and caret highlight range', () => {
  const raw = [
    "C:\\Users\\test\\AppData\\Local\\Temp\\att-eval\\run-abc\\solution.cpp: In function 'int main()':",
    "C:\\Users\\test\\AppData\\Local\\Temp\\att-eval\\run-abc\\solution.cpp:5:5: error: expected ',' or ';' before 'cout'",
    '    5 |     cout << a << endl;',
    '      |     ^~~~',
    "C:\\Users\\test\\AppData\\Local\\Temp\\att-eval\\run-abc\\solution.cpp:6:12: error: 'foo' was not declared in this scope",
    '    6 |     return foo;',
    '      |            ^~~',
    "C:\\Users\\test\\AppData\\Local\\Temp\\att-eval\\run-abc\\solution.cpp:7:3: warning: unused variable 'x'",
    '    7 |   int x;',
    '      |   ^~~',
  ].join('\n');

  const diagnostics = parseError(raw, { language: 'cpp', stage: 'compile' });
  assert.deepEqual(pick(diagnostics), [
    { line: 5, column: 5, endColumn: 8, message: "expected ',' or ';' before 'cout'", stage: 'compile' },
    { line: 6, column: 12, endColumn: 14, message: "'foo' was not declared in this scope", stage: 'compile' },
  ]);
  assert.equal(diagnostics[0].file.endsWith('solution.cpp'), true);
});

test('ignores diagnostics from other source files and keeps warnings out', () => {
  const raw = [
    'other.cpp:1:1: error: unrelated file error',
    'solution.cpp:2:9: warning: unused variable',
    '    2 |     int unused = 1;',
    '      |         ^~~~~~',
    'solution.cpp:3:1: fatal error: missing.h: No such file or directory',
  ].join('\n');

  const diagnostics = parseError(raw, { language: 'cpp', stage: 'compile' });
  assert.deepEqual(pick(diagnostics), [
    { line: 3, column: 1, endColumn: null, message: 'missing.h: No such file or directory', stage: 'compile' },
  ]);
});

test('parses javac localized errors and derives column from caret lines', () => {
  const line3Source = '        int x = 1';
  const line4Source = '        System.out.println(x)';
  const raw = [
    `Main.java:3: 错误: 需要';'`,
    line3Source,
    `${' '.repeat(line3Source.length)}^`,
    `Main.java:4: error: ';' expected`,
    line4Source,
    `${' '.repeat(line4Source.length)}^`,
    '2 个错误',
  ].join('\n');

  const diagnostics = parseError(raw, { language: 'java', stage: 'compile' });
  assert.deepEqual(pick(diagnostics), [
    {
      line: 3,
      column: line3Source.length + 1,
      endColumn: line3Source.length + 1,
      message: "需要';'",
      stage: 'compile',
    },
    {
      line: 4,
      column: line4Source.length + 1,
      endColumn: line4Source.length + 1,
      message: "';' expected",
      stage: 'compile',
    },
  ]);
});

test('parses Python SyntaxError blocks with caret columns', () => {
  const syntax = ['  File "solution.py", line 3', '    if x', `${' '.repeat(8)}^`, "SyntaxError: expected ':'"].join(
    '\n',
  );
  assert.deepEqual(pick(parseError(syntax, { language: 'python', stage: 'compile' })), [
    { line: 3, column: 5, endColumn: 5, message: "SyntaxError: expected ':'", stage: 'compile' },
  ]);

  const indented = [
    '  File "solution.py", line 2',
    '    if True',
    `${' '.repeat(11)}^`,
    "SyntaxError: expected ':'",
  ].join('\n');
  assert.deepEqual(pick(parseError(indented, { language: 'python', stage: 'compile' })), [
    { line: 2, column: 8, endColumn: 8, message: "SyntaxError: expected ':'", stage: 'compile' },
  ]);

  const unclosed = [
    '  File "solution.py", line 1',
    '    x = (',
    `${' '.repeat(8)}^`,
    "SyntaxError: '(' was never closed",
  ].join('\n');
  assert.deepEqual(pick(parseError(unclosed, { language: 'python', stage: 'compile' })), [
    { line: 1, column: 5, endColumn: 5, message: "SyntaxError: '(' was never closed", stage: 'compile' },
  ]);
});

test('parses single-line Python Sorry errors', () => {
  const raw =
    "Sorry: IndentationError: expected an indented block after 'if' statement on line 1 (solution.py, line 2)";
  assert.deepEqual(pick(parseError(raw, { language: 'python', stage: 'compile' })), [
    {
      line: 2,
      column: null,
      endColumn: null,
      message: "IndentationError: expected an indented block after 'if' statement on line 1",
      stage: 'compile',
    },
  ]);
});

test('parses Python runtime tracebacks and points at the failing line', () => {
  const simple = [
    'Traceback (most recent call last):',
    '  File "C:\\Users\\test\\AppData\\Local\\Temp\\att-eval\\run-x\\solution.py", line 7, in <module>',
    '    main()',
    `${' '.repeat(4)}~~~~^^`,
    '  File "C:\\Users\\test\\AppData\\Local\\Temp\\att-eval\\run-x\\solution.py", line 4, in main',
    '    a = 1 / 0',
    `${' '.repeat(8)}~~^~~`,
    'ZeroDivisionError: division by zero',
    '',
  ].join('\n');
  assert.deepEqual(pick(parseError(simple, { language: 'python', stage: 'runtime' })), [
    { line: 4, column: 5, endColumn: 9, message: 'ZeroDivisionError: division by zero', stage: 'runtime' },
  ]);

  const nested = [
    'Traceback (most recent call last):',
    '  File "solution.py", line 8, in <module>',
    '    f()',
    `${' '.repeat(4)}~^^`,
    '  File "solution.py", line 6, in f',
    '    return g()',
    '  File "solution.py", line 3, in g',
    '    return arr[3]',
    `${' '.repeat(11)}~~~^^^`,
    'IndexError: list index out of range',
  ].join('\n');
  assert.deepEqual(pick(parseRuntimeError(nested, { language: 'python' })), [
    { line: 3, column: 8, endColumn: 13, message: 'IndexError: list index out of range', stage: 'runtime' },
  ]);
});

test('parses Java runtime stack traces', () => {
  const raw = [
    'Exception in thread "main" java.lang.ArithmeticException: / by zero',
    '\tat Main.main(Main.java:4)',
  ].join('\n');
  assert.deepEqual(pick(parseError(raw, { language: 'java', stage: 'runtime' })), [
    { line: 4, column: null, endColumn: null, message: 'ArithmeticException: / by zero', stage: 'runtime' },
  ]);
});

test('returns no diagnostics for unstructured errors', () => {
  assert.deepEqual(parseError('编译超时', { language: 'cpp', stage: 'compile' }), []);
  assert.deepEqual(parseError('', { language: 'python', stage: 'compile' }), []);
  assert.deepEqual(parseCompilerOutput("ld: undefined reference to `foo()'", { language: 'cpp' }), []);
  assert.deepEqual(parseRuntimeError('Segmentation fault', { language: 'cpp' }), []);
});
