'use strict';

const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'GymIQ.js'));
const installable = fs.readFileSync(path.join(root, 'GymIQ.user.js'));

if (!source.equals(installable)) {
  console.error('GymIQ.user.js is out of sync. Run: npm run sync');
  process.exitCode = 1;
} else {
  console.log('Installable userscript matches canonical source.');
}
