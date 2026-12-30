#!/usr/bin/env node
// Process entry for reset-admin: hands the environment to the command and exits
// with its status.
import { runResetAdmin } from '../src/cli/reset-admin.js';

process.exitCode = await runResetAdmin(process.env, {
  stdout: (s) => process.stdout.write(s),
  stderr: (s) => process.stderr.write(s),
});
