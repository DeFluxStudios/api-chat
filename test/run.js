// Runs every *.test.js beside this file: node test/run.js (or npm test)
const fs = require('fs');
const path = require('path');

for (const f of fs.readdirSync(__dirname).filter((x) => x.endsWith('.test.js')).sort()) require(path.join(__dirname, f));
