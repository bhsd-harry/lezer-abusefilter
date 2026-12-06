/* eslint-disable unicorn/no-declarations-before-early-exit */
import {ParserException} from './ParserException.js';
import {TokenType} from './TokenType.js';
import {valueKeywords, conditionKeywords} from './Tokenizer.js';
import {Token} from './Token.js';
import type {Dialect, Suggestion} from './analyzer';

const boolOps = ['&', '|', '^'],
	equalityOps = ['==', '===', '!=', '!==', '='],
	orderOps = ['<', '>', '<=', '>='],
	arithOps = ['+', '-', '*', '/', '%', '**'],
	unaryOps = ['+', '-'],
	numberTypes = new Set<TokenType | undefined>([TokenType.FloatLiteral, TokenType.IntLiteral]);

/**
 * A parser for the AbuseFilter syntax.
 * @param TNode The type of the nodes in the expression tree.
 *
 * Based on https://phabricator.wikimedia.org/diffusion/EABF/browse/master/includes/Parser/AFPTreeParser.php
 */
export class Parser {
	/** Stores the sequence of tokens that the parser is currently processing. */
	declare private tokens: readonly Token[];

	/** The current token */
	declare private current: Token;

	/** The position of the current token */
	declare private mPos: number;
	// TODO: It'd be better to use some Queue<Token> like structure to avoid using mPos and mCur

	/** Non-syntax errors found during parsing. */
	declare private diagnostics: ParserException[];

	/** Local variables declared in the filter. */
	private locals = new Map<string, [Token, [number, number]?]>();

	/** Local variables used in the filter. */
	private usedLocals = new Set<string>();

	/**
	 * @param dialect
	 */
	public constructor(private dialect: Dialect) {}

	/**
	 * Parses a list of AbuseFilter tokens into an expression tree.
	 *
	 * @param tokens The tokens to parse.
	 * @returns The parsed expression tree.
	 */
	public parse(tokens: readonly Token[]): void {
		this.tokens = tokens;
		this.mPos = -1; // -1 so that the first call to move() sets it to 0
		this.diagnostics = [];
		this.locals.clear();
		this.usedLocals.clear();
		this.doLevelEntry();
		for (const [local, [token, range]] of this.locals) {
			if (!this.usedLocals.has(local)) {
				this.throwToken(token, 'Unused local', true, 'warning', range && {
					range,
					insert: '',
					desc: 'Remove var declaration',
				});
			}
		}
		if (this.diagnostics.length > 0) {
			const error = this.diagnostics.pop()!;
			error.warnings = this.diagnostics;
			throw error;
		}
	}

	/**
	 * Advances the parser to the next token in the filter code.
	 */
	private move(): void {
		this.mPos++;
		this.current = this.tokens[this.mPos]!;
	}

	/**
	 * getState() function allows parser state to be rollbacked to several tokens
	 * back.
	 *
	 * @returns AFPParserState
	 */
	private getState(): [Token, number] {
		return [this.current, this.mPos];
	}

	/**
	 * setState() function allows parser state to be rollbacked to several tokens
	 * back.
	 * TODO: This should not be needed at all
	 * @param AFPParserState state
	 * @param state
	 */
	private setState(state: [Token, number]): void {
		[this.current, this.mPos] = state;
	}

	/**
	 * Convenience function for checking the current token type and value.
	 * @param type The token type to check.
	 * @param value The token value to check. Can be a string, an array of strings or absent.
	 * @returns True if type and value are equal. If value is an array, returns true if the token value is in the array.
	 */
	private is(type: TokenType, value?: string[] | string): boolean {
		return this.current.is(type, value);
	}

	/**
	 * Convenience function for checking if the current token is an assignment operator.
	 * @returns True if the current token is an assignment operator.
	 */
	private isAssignment(): boolean {
		return this.current.isAssignment();
	}

	/**
	 * Convenience function for checking the next token type and value.
	 * @param type The token type to check.
	 * @param value The token value to check. Can be a string, an array of strings or absent.
	 * @returns True if type and value are equal. If value is an array, returns true if the token value is in the array.
	 */
	private nextIs(type: TokenType, value?: string[] | string): boolean {
		return this.tokens[this.mPos + 1]!.is(type, value);
	}

	/**
	 * Convenience function for checking if an identifier is a keyword.
	 * @param identifier The identifier to check.
	 * @returns True if the identifier is a keyword.
	 */
	private isKeyword(identifier: string): boolean {
		return this.dialect.keywords?.includes(identifier)
			|| valueKeywords.has(identifier)
			|| conditionKeywords.has(identifier);
	}

	/* Levels */

	/**
	 * Handles unexpected characters after the expression.
	 * @returns Null only if no statements
	 */
	private doLevelEntry(): void {
		this.doLevelSemicolon();

		// At the top level, the filter consists of a single expression.
		// Thus, the only legal token to be found later is the end of the stream.
		if (!this.is(TokenType.EndOfStream)) {
			this.throwUnexpectedToken();
		}
	}

	/** Handles the semicolon operator. */
	private doLevelSemicolon(): Token | null {
		let statement: Token | null = null;
		do {
			// At the first iteration it can be garbage but the variable is used only
			// if there are at least two statements. It's guaranteed to be set correctly then.
			this.move();
			if (this.is(TokenType.EndOfStream) || this.is(TokenType.Parenthesis, ')')) {
				// Handle special cases which the other parser handled in doLevelAtom
				break;
			}

			// Allow empty statements.
			if (this.is(TokenType.StatementSeparator)) {
				continue;
			}
			statement = this.doLevelSet();
		} while (this.is(TokenType.StatementSeparator));
		return statement;
	}

	/** Handles variable assignment. */
	private doLevelSet(): Token | null {
		if (this.is(TokenType.Identifier)) {
			// Speculatively parse the assignment statement assuming it can
			// potentially be an assignment, but roll back if it isn't.
			const initialState = this.getState();
			const {current, mPos} = this;
			this.move();
			if (this.isAssignment()) {
				const op = this.current;
				this.throwInternal(current);
				this.move();
				const next = this.doLevelSet(),
					prev = this.tokens[mPos - 1];
				this.locals.set(current.value.toLowerCase(), [
					current,
					prev?.isAssignment() || next?.isAssignment()
						? [current.start, op.end]
						: [(prev?.is(TokenType.StatementSeparator) ? prev : current).start, this.current.start],
				]);
				return op;
			}
			if (this.is(TokenType.SquareBracket, '[')) {
				this.move();

				// Parse index offset.
				if (!this.is(TokenType.SquareBracket, ']')) {
					this.setState(initialState);
					this.move();
					this.doLevelSemicolon();
					if (!this.is(TokenType.SquareBracket, ']')) {
						this.throwExpectedNotFound(']');
					}
				}
				this.move();
				if (this.isAssignment()) {
					const op = this.current;
					if (!this.throwInternal(current)) {
						this.throwUndefined(current);
					}
					this.move();
					this.doLevelSet();

					return op;
				}
			}

			// If we reached this point, we did not find an assignment. Roll back
			// and assume this was just a literal.
			this.setState(initialState);
		}
		return this.doLevelConditions();
	}

	/** Handles ternary operator and if-then-else-end. */
	private doLevelConditions(): Token | null {
		if (this.is(TokenType.Keyword, 'if')) {
			const {current} = this;
			this.move();
			this.doLevelBoolOps();
			if (!this.is(TokenType.Keyword, 'then')) {
				this.throwExpectedNotFound('then');
			}
			this.move();
			this.doLevelConditions();
			if (this.is(TokenType.Keyword, 'else')) {
				this.move();
				this.doLevelConditions();
			}
			if (!this.is(TokenType.Keyword, 'end')) {
				this.throwExpectedNotFound('end');
			}
			this.move();
			return current;
		}
		const condition = this.doLevelBoolOps();
		if (this.is(TokenType.Operator, '?')) {
			const {current} = this;
			this.move();
			this.doLevelConditions();
			if (!this.is(TokenType.Operator, ':')) {
				this.throwExpectedNotFound(':');
			}
			this.move();
			this.doLevelConditions();
			return current;
		}
		return condition;
	}

	/**
	 * Handles logic/arithmetic operators.
	 * @param ops The operators to handle.
	 * @param method The method to call for the next level.
	 */
	private doLevelBinaryOps(ops: string[], method: 'doLevelCompares' | 'doLevelBoolInvert'): Token | null {
		let leftOperand = this[method]();
		while (this.is(TokenType.Operator, ops)) {
			leftOperand = this.current;
			this.move();
			this[method]();
		}
		return leftOperand;
	}

	/** Handles logic operators. */
	private doLevelBoolOps(): Token | null {
		return this.doLevelBinaryOps(boolOps, 'doLevelCompares');
	}

	/** Handles comparison operators. */
	// eslint-disable-next-line @typescript-eslint/no-unused-private-class-members
	private doLevelCompares(): Token | null {
		let leftOperand = this.doLevelArithRels();

		// Only allow either a single operation, or a combination of a single equalityOps and a single
		// orderOps. This resembles what PHP does, and allows `a < b == c` while rejecting `a < b < c`
		let allowedOps = [...equalityOps, ...orderOps];
		while (this.is(TokenType.Operator, allowedOps)) {
			leftOperand = this.current;
			const disallowedOps = this.is(TokenType.Operator, equalityOps) ? equalityOps : orderOps;
			allowedOps = allowedOps.filter(op => !disallowedOps.includes(op));
			this.move();
			this.doLevelArithRels();
		}
		return leftOperand;
	}

	/** Handle arithmetic operators. */
	private doLevelArithRels(): Token | null {
		return this.doLevelBinaryOps(arithOps, 'doLevelBoolInvert');
	}

	/** Handles boolean inversion. */
	// eslint-disable-next-line @typescript-eslint/no-unused-private-class-members
	private doLevelBoolInvert(): Token | null {
		if (this.is(TokenType.Operator, '!')) {
			const {current} = this;
			this.move();
			this.doLevelKeywordOperators();
			return current;
		}
		return this.doLevelKeywordOperators();
	}

	/** Handles keyword operators. */
	private doLevelKeywordOperators(): Token | null {
		const leftOperand = this.doLevelUnarys();
		if (this.is(TokenType.Keyword, this.dialect.keywords ?? [])) {
			const {current} = this;
			this.move();
			this.doLevelUnarys();
			return current;
		}
		return leftOperand;
	}

	/** Handles unary operators. */
	private doLevelUnarys(): Token | null {
		if (this.is(TokenType.Operator, unaryOps)) {
			const {current} = this;
			this.move();
			const operand = this.doLevelArrayElements();
			if (numberTypes.has(operand?.type)) {
				// Merge the minus sign with the number literal
				const {start, value} = current,
					token = new Token(operand!.type, value + operand!.value, start, operand!.end - start);
				return token;
			}
			return current;
		}
		return this.doLevelArrayElements();
	}

	/** Handles accessing an array element by an offset. */
	private doLevelArrayElements(): Token | null {
		let array = this.doLevelParenthesis();
		while (this.is(TokenType.SquareBracket, '[')) {
			array = this.current;
			const index = this.doLevelSemicolon(); // TODO: index could be null, but the original parser acts this way
			if (!this.is(TokenType.SquareBracket, ']')) {
				this.throwExpectedNotFound(']');
			} else if (numberTypes.has(index?.type) && Number(index!.value) <= -1) {
				this.throwToken(index!, 'Negative array index');
			}
			this.move();
		}
		return array;
	}

	/** Handles parenthesis. */
	private doLevelParenthesis(): Token | null {
		if (this.is(TokenType.Parenthesis, '(')) {
			if (this.nextIs(TokenType.Parenthesis, ')')) {
				// Empty parentheses are never allowed
				this.move();
				this.throwUnexpectedToken();
			}
			// TODO: result could be null, but the original parser acts this way
			const result = this.doLevelSemicolon();
			if (!this.is(TokenType.Parenthesis, ')')) {
				this.throwExpectedNotFound(')');
			}
			this.move();
			return result;
		}
		return this.doLevelFunction();
	}

	/** Handles function calls. */
	private doLevelFunction(): Token {
		if (this.is(TokenType.Identifier) && this.nextIs(TokenType.Parenthesis, '(')) {
			if (this.dialect.functions?.includes(this.current.value) === false) {
				this.throw('Unrecognized function');
			}
			const {current, mPos} = this;
			this.move();
			if (this.nextIs(TokenType.Parenthesis, ')')) {
				this.throwToken(current, 'No arguments given to function');
				this.move();
			} else {
				let setFlag = current.is(TokenType.Identifier, ['set', 'set_var']),
					arg: string | undefined;
				do {
					const thisArg = this.doLevelSemicolon();
					if (setFlag) {
						setFlag = false;
						if (thisArg?.type === TokenType.StringLiteral) {
							const {value, start, end} = thisArg,
								identifier = new Token(TokenType.Identifier, value, start, end - start);
							this.throwInternal(identifier);
							arg = value.toLowerCase();
							this.locals.set(arg, [identifier]);
						} else if (thisArg) {
							this.throwToken(
								thisArg,
								'First argument of set/set_var must be string literal instead of',
							);
						}
					}
				} while (this.is(TokenType.Comma));
				if (!this.is(TokenType.Parenthesis, ')')) {
					this.throwExpectedNotFound(')');
				} else if (arg !== undefined) {
					const prev = this.tokens[mPos - 1],
						{start} = prev?.is(TokenType.StatementSeparator) ? prev : current;
					this.locals.get(arg)?.push([start, this.current.end]);
				}
			}
			this.move();
			return current;
		}
		return this.doLevelAtom();
	}

	/** Handle literals. */
	private doLevelAtom(): Token {
		const {current} = this,
			{type, value} = current,
			lc = value.toLowerCase();
		switch (type) {
			case TokenType.Identifier:
				if (this.dialect.disabled?.includes(lc)) {
					this.throw('Use of disabled', true, true);
				} else if (this.dialect.deprecated?.includes(lc)) {
					this.throw('Use of deprecated', true, true, 'warning');
				} else if (this.dialect.functions?.includes(value) || this.isKeyword(value)) {
					this.throw('Incorrect use of internal');
				} else if (!this.dialect.variables?.includes(lc)) {
					this.throwUndefined();
				}
				break;
			case TokenType.StringLiteral:
			case TokenType.FloatLiteral:
			case TokenType.IntLiteral:
				break;
			case TokenType.Keyword:
				if (valueKeywords.has(value)) {
					break;
				}
				this.throw('Unrecognized', false);
				break;
			case TokenType.SquareBracket:
				if (value === '[') {
					while (true) {
						this.move();
						if (this.is(TokenType.SquareBracket, ']')) {
							break;
						}
						this.doLevelSet();
						if (this.is(TokenType.SquareBracket, ']')) {
							break;
						}
						if (!this.is(TokenType.Comma)) {
							this.throwExpectedNotFound('," or "]');
						}
					}
					break;
				}
				// fall through
			default:
				this.throwUnexpectedToken();
		}
		this.move();
		return current;
	}

	/**
	 * Prepares a ParserException for the given token.
	 * @param token
	 * @param message
	 * @param quiet Whether to suppress the error.
	 * @param lower Whether to convert the token value to lowercase.
	 * @param severity
	 * @param suggestion A suggestion for the user to fix the error.
	 */
	private getException(
		token: Token,
		message: string,
		quiet: boolean,
		lower?: boolean,
		severity?: 'error' | 'warning',
		suggestion?: Suggestion,
	): ParserException {
		const {type, value, start, end} = token,
			v = lower ? value.toLowerCase() : value;
		return new ParserException(
			`${message} ${TokenType[type]} ${v && JSON.stringify(v)}`,
			start,
			end,
			suggestion,
			quiet ? undefined : this.diagnostics,
			severity,
		);
	}

	/**
	 * Throws an exception stating a given token.
	 * @param token
	 * @param message
	 * @param lower Whether to convert the token value to lowercase.
	 * @param severity
	 * @param suggestion A suggestion for the user to fix the error.
	 */
	private throwToken(
		token: Token,
		message: string,
		lower?: boolean,
		severity?: 'error' | 'warning',
		suggestion?: Suggestion,
	): void {
		this.diagnostics.push(this.getException(token, message, true, lower, severity, suggestion));
	}

	/**
	 * Throws an exception stating the current token.
	 * @param message
	 * @param quiet Whether to suppress the error.
	 * @param lower Whether to convert the token value to lowercase.
	 * @param severity
	 */
	private throw(message: string, quiet: false): never;
	private throw(message: string, quiet?: true, lower?: boolean, severity?: 'error' | 'warning'): void;
	private throw(message: string, quiet = true, lower?: boolean, severity?: 'error' | 'warning'): void {
		const error = this.getException(this.current, message, quiet, lower, severity);
		if (!quiet) {
			throw error;
		}
		this.diagnostics.push(error);
	}

	/**
	 * Throws an exception stating that the found token was not expected
	 */
	private throwUnexpectedToken(): never {
		this.throw('Unexpected', false);
	}

	/**
	 * Throws an exception stating that an expected token was not found.
	 * @param expected The expected token.
	 */
	private throwExpectedNotFound(expected: string): never {
		this.throw(`Expected "${expected}" instead of`, false);
	}

	/**
	 * Throws an exception stating that an internal identifier is being redeclared.
	 * @param token The token being assigned to.
	 */
	private throwInternal(token: Token): boolean {
		const {functions, variables, deprecated, disabled} = this.dialect,
			value = token.value.toLowerCase();
		if (
			functions?.includes(value)
			|| variables?.includes(value)
			|| deprecated?.includes(value)
			|| disabled?.includes(value)
			|| this.isKeyword(value)
		) {
			this.throwToken(token, 'Assign to internal', true);
			return true;
		}
		return false;
	}

	/**
	 * Throws an exception stating that an undefined local variable is being used.
	 * @param token The token being assigned to.
	 */
	private throwUndefined(token = this.current): boolean {
		const value = token.value.toLowerCase();
		if (!this.locals.has(value)) {
			this.throwToken(token, 'Undefined local', true, 'warning');
			return true;
		}
		this.usedLocals.add(value);
		return false;
	}
}

//
// Parsing levels:
// 0. Entry
// 1. Semicolon-separated statements
// 2. Assignments
// 3. Conditions
// 4. Logical operators
// 5. Comparison operators
// 6. Arithmetic operators (addition)
// 7. Arithmetic operators (multiplication)
// 8. Arithmetic operators (exponentiation)
// 9. Boolean negation
// 10. Keyword operators
// 11. Unary arithmetic operators
// 12. Array indexing
// 13. Parentheses
// 14. Function calls
// 15. Atoms (literals, variables)
//
