import config, {browser, browserES10, reDoS, getOxlintConfig} from '@bhsd/code-standard';

const oxlintConfig = getOxlintConfig([
	{
		ignores: ['**/*.js'],
	},
	...config,
	...reDoS,
	browser,
	{
		files: ['src/*.ts'],
		rules: browserES10.rules,
	},
	{
		files: ['analyzer/**/*.ts'],
		rules: {
			'jsdoc/check-indentation': 0,
			'jsdoc/check-param-names': 0,
			'jsdoc/require-description': 0,
			'jsdoc/require-param-description': 0,
			'jsdoc/require-throws': 0,
			'@typescript-eslint/class-methods-use-this': 0,
			'unicorn/prefer-code-point': 0,
		},
	},
	{
		files: ['test/**/*.ts'],
		rules: {
			'unicorn/no-top-level-side-effects': 0,
		},
	},
]);

export default oxlintConfig;
