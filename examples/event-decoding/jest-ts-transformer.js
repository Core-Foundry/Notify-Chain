// Thin wrapper so Jest can reference ts-jest via a relative path,
// avoiding issues with the semicolon in the workspace root directory.
module.exports = require('./node_modules/ts-jest');
