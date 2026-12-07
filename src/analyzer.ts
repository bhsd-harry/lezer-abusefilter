import {data} from './tokens.js';
import analyze from '../analyzer/analyzer.js';
import type {LintSource, Diagnostic} from '@codemirror/lint';
import type {ParserException} from '../analyzer/analyzer.js';

/**
 * Lint source derived from [AbuseFilter analyzer](https://meta.wikimedia.org/wiki/User:Msz2001/AbuseFilter_analyzer).
 * @ignore
 */
export const analyzer: LintSource = ({state: {doc}}) => {
	try {
		analyze(doc.toString(), data);
	} catch (e) {
		const {from: f, warnings = []} = e as ParserException;
		if (f === undefined) { // eslint-disable-line @typescript-eslint/no-unnecessary-condition
			throw e;
		}
		return [...warnings, e as ParserException]
			.map(({from, to = from, message, severity = 'error', suggestion}): Diagnostic => ({
				from,
				to,
				severity,
				source: 'AbuseFilter analyzer',
				message,
				...suggestion && {
					actions: [
						{
							name: suggestion.desc,
							apply(view, start, end): void {
								if (start === from && end === to) {
									const {range, insert} = suggestion;
									view.dispatch({
										changes: {from: range[0], to: range[1], insert},
									});
								}
							},
						},
					],
				},
			}));
	}
	return [];
};
