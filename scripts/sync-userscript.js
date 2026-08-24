'use strict';

const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const sourcePath = path.join(root, 'GymIQ.js');
const installPath = path.join(root, 'GymIQ.user.js');

fs.copyFileSync(sourcePath, installPath);
console.log('Synced GymIQ.user.js from canonical GymIQ.js.');
