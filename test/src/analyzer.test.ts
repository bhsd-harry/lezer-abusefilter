import assert from 'assert';
import {describe, it} from '@bhsd/test-util/mocha';
import analyze from '../../analyzer/analyzer.js';
import {data, updateData} from '../../dist/tokens.js';
import dialect from './dialect.js';
import tests from '../parserTests.json' with {type: 'json'};
import type {ParserException} from '../../analyzer/analyzer';

updateData(dialect);

describe('Analyzer Tests', () => {
	const re = /(?:[)\]'"]|(?<![\w.])[\w.]+)[^)\]'"\w.]*$/u;
	for (const {desc, code} of tests) {
		it(desc, () => {
			try {
				analyze(code, data);
			} catch (e) {
				if (!(e as ParserException).message.startsWith('Unused local ')) {
					(e as Error).cause = {message: `\n${code}`};
					throw e;
				}
			}

			const {index} = re.exec(code)!,
				incomplete = code.slice(0, index);
			assert.throws(
				() => {
					analyze(incomplete, data);
				},
				({from, to, message, warnings}: ParserException) => !warnings?.length
					&& (from === index || to === index && /^Unclosed (?:comment|string literal)$/u.test(message)),
			);
		});
	}
});

describe('Analyzer quick fix tests', () => {
	it('unclosed comments', () => {
		assert.throws(
			() => {
				analyze('/* comment', data);
			},
			{
				message: 'Unclosed comment',
				suggestion: {
					range: [10, 10],
					insert: '*/',
					desc: 'Close the comment',
				},
			},
		);
	});
	it('unclosed strings', () => {
		assert.throws(
			() => {
				analyze('"string', data);
			},
			{
				message: 'Unclosed string literal',
				suggestion: {
					range: [7, 7],
					insert: '"',
					desc: 'Close the string',
				},
			},
		);
		assert.throws(
			() => {
				analyze("'\nstring", data);
			},
			{
				message: 'Unclosed string literal',
				suggestion: {
					range: [8, 8],
					insert: "'",
					desc: 'Close the string',
				},
			},
		);
		assert.throws(
			() => {
				analyze("'\\", data);
			},
			{
				message: 'Unclosed string literal',
				suggestion: {
					range: [2, 2],
					insert: String.raw`\'`,
					desc: 'Close the string',
				},
			},
		);
	});
	it('unused local variables', () => {
		assert.throws(
			() => {
				analyze('; a := 1', data);
			},
			{
				message: 'Unused local Identifier "a"',
				suggestion: {
					range: [0, 8],
					insert: '',
					desc: 'Remove var declaration',
				},
			},
		);
		assert.throws(
			() => {
				analyze('a := 1;', data);
			},
			{
				message: 'Unused local Identifier "a"',
				suggestion: {
					range: [0, 6],
					insert: '',
					desc: 'Remove var declaration',
				},
			},
		);
		assert.throws(
			() => {
				analyze('(a := 1)', data);
			},
			{
				message: 'Unused local Identifier "a"',
				suggestion: {
					range: [1, 7],
					insert: '',
					desc: 'Remove var declaration',
				},
			},
		);
		assert.throws(
			() => {
				analyze('a := b := 1;', data);
			},
			{
				message: 'Unused local Identifier "a"',
				suggestion: {
					range: [0, 4],
					insert: '',
					desc: 'Remove var declaration',
				},
			},
		);
		assert.throws(
			() => {
				analyze('a := b := 1; a', data);
			},
			{
				message: 'Unused local Identifier "b"',
				suggestion: {
					range: [5, 9],
					insert: '',
					desc: 'Remove var declaration',
				},
			},
		);
	});
	it('unused set/set_var functions', () => {
		assert.throws(
			() => {
				analyze('set( "a", 1 );', data);
			},
			{
				message: 'Unused local Identifier "a"',
				suggestion: {
					range: [0, 13],
					insert: '',
					desc: 'Remove var declaration',
				},
			},
		);
		assert.throws(
			() => {
				analyze("; set_var( 'a', 1 );", data);
			},
			{
				message: 'Unused local Identifier "a"',
				suggestion: {
					range: [0, 19],
					insert: '',
					desc: 'Remove var declaration',
				},
			},
		);
		assert.throws(
			() => {
				analyze('set(a, 1);', data);
			},
			{
				message: 'First argument of set/set_var must be string literal instead of Identifier "a"',
				suggestion: undefined,
			},
		);
	});
});
