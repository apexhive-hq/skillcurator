#!/usr/bin/env node
import { startMcpServer } from './mcp.js';

await startMcpServer(process.cwd());
