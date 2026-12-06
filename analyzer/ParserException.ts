import type {ParserException as ParserExceptionInterface, Suggestion} from './analyzer';

/**
 * A simple class modelling a parser exception.
 */
export class ParserException extends Error implements ParserExceptionInterface {
	/**
	 *
	 */
	public constructor(
		message: string,
		public from: number,
		public to?: number,
		public suggestion?: Suggestion,
		public warnings?: ParserException[],
		public severity?: 'error' | 'warning',
	) {
		super(message);
	}
}
