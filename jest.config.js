/** @type {import('ts-jest/dist/types').InitialOptionsTsJest} */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
};

// Angular owns its own Vitest test environment.
module.exports.testPathIgnorePatterns = [
  ...(module.exports.testPathIgnorePatterns || [
    "/node_modules/"
  ]),
  "<rootDir>/staff-ui/"
];
