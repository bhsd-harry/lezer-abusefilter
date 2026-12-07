import {ExternalTokenizer} from '@lezer/lr';
import {
	Callee,
	Func,
	VarName,
	DeprecatedVar,
	DisabledVar,
	GlobalVar,
	Num,
	Rel,
} from './parser.terms.js';
import {conditionKeywords} from '../analyzer/analyzer.js';
import type {InputStream} from '@lezer/lr';
import type {Dialect} from '../analyzer/analyzer.js';

export const data: Required<Dialect> = {
	functions: [],
	variables: [],
	deprecated: [],
	disabled: [],
	keywords: [],
	hoverInfo: new Map(),
};

const ch = {
	Space: 32,
	Underscore: 95,
	Dot: 46,
	LPar: 40,
	A: 65,
	Z: 90,
	a: 97,
	z: 122,
	0: 48,
	9: 57,
};

const isSpace = (code: number): boolean => code === ch.Space || code >= 9 && code <= 13;

const isNum = (code: number): boolean => code >= ch[0] && code <= ch[9];

const isAlphaNum = (code: number): boolean => code === ch.Underscore
	|| isNum(code)
	|| code >= ch.A && code <= ch.Z
	|| code >= ch.a && code <= ch.z;

const eat = (input: InputStream, predicate: (code: number) => boolean): string => {
	let word = '';
	while (predicate(input.next)) {
		word += String.fromCodePoint(input.next);
		input.advance();
	}
	return word;
};

// 16-, 8-, 2-base integers and decimal numbers
const reNum = /^(?:0x[\dA-Fa-f]+|0o[0-7]+|0b[01]+|\d+(?:\.\d*)?|\.\d+)$/u;

export const startKeywords = new Set(['true', 'false', 'null', 'if']);

export const updateData = (dialect?: Dialect): void => {
	if (dialect) {
		// eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
		dialect.keywords &&= dialect.keywords.filter(k => !startKeywords.has(k) && !conditionKeywords.has(k));
		Object.assign(data, dialect);
	}
};

export const relations = new ExternalTokenizer(input => {
	const word = eat(input, isAlphaNum);
	if (data.keywords.includes(word)) {
		input.acceptToken(Rel);
	}
});

export const tokens = new ExternalTokenizer(input => {
	let word = eat(input, isAlphaNum);
	const hasDot = input.next === ch.Dot;
	if (hasDot) {
		word += '.';
		input.advance();
		word += eat(input, isNum);
	}
	if (startKeywords.has(word)) {
		//
	} else if (reNum.test(word)) {
		input.acceptToken(Num);
	} else if (!hasDot && word) {
		// variable name may start with digit
		let offset = 0;
		while (isSpace(input.next)) {
			offset--;
			input.advance();
		}
		// There may be spaces between function name and "("
		if (input.next === ch.LPar) {
			input.acceptToken(data.functions.includes(word) ? Func : Callee, offset);
		} else {
			word = word.toLowerCase();
			if (data.disabled.includes(word)) {
				input.acceptToken(DisabledVar, offset);
			} else if (data.deprecated.includes(word)) {
				input.acceptToken(DeprecatedVar, offset);
			} else {
				input.acceptToken(data.variables.includes(word) ? GlobalVar : VarName, offset);
			}
		}
	}
});
