#!/usr/bin/env node
'use strict';
require('../lib/cli').main(process.argv.slice(2)).then(
  (code) => { process.exitCode = code; },
  (e) => { process.stderr.write('lake-limit: unexpected error: ' + (e && e.message ? e.message : e) + '\n'); process.exitCode = 1; }
);
