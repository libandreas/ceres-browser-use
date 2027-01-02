#!/usr/bin/env node
'use strict';

const fs = require('node:fs/promises');
const http = require('node:http');
const readline = require('node:readline');
const { setTimeout: delay } = require('node:timers/promises');
const { ENDPOINT, TOKEN_PATH, mcpKey, startStandalone } = require('./server.js');

let standalone;
let starting;

function request(route, body, key) {
	return new Promise((resolve, reject) => {
		const req = http.request(ENDPOINT + route, {
			agent: false,
			method: body ? 'POST' : 'GET',
			headers: body ? { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` } : {}
		}, response => {
			const chunks = [];
			response.on('data', chunk => chunks.push(chunk));
			response.on('error', reject);
			response.on('end', () => resolve({
				status: response.statusCode,
				text: Buffer.concat(chunks).toString('utf8')
			}));
		});
		req.setTimeout(body ? 120000 : 2000, () => req.destroy(new Error(`${route} timed out`)));
		req.on('error', reject);
		req.end(body);
	});
}

async function ensureServerRunning() {
	const deadline = Date.now() + 95000;
	while (Date.now() < deadline) {
		let health;
		try {
			health = await request('/health');
		} catch (error) {
			if (error.code === 'ECONNRESET') { await delay(100); continue; }
			if (error.code !== 'ECONNREFUSED') throw error;
			// Give the editor priority during a handoff. Binding the port is
			// atomic, so only one of several launchers can become the host.
			await delay(standalone?.closing ? 600 : 150);
			try {
				standalone = await startStandalone();
			} catch (failure) {
				if (failure.code !== 'EADDRINUSE') throw failure;
			}
			continue;
		}
		if (health.status === 503) { await delay(150); continue; }
		let status;
		try { status = JSON.parse(health.text); } catch { status = null; }
		if (health.status !== 200 || status?.ok !== true || status.server?.name !== 'browser-mcp-server' ||
			status.endpoint !== `${ENDPOINT}/mcp` || !['standalone', 'vscode'].includes(status.mode)) {
			throw new Error('Port 3210 is already in use by a host without browser MCP support.');
		}
		const token = await fs.readFile(TOKEN_PATH, 'utf8');
		if (!/^[a-f0-9]{64}$/.test(token)) throw new Error('Invalid local MCP session.');
		return mcpKey(token);
	}
	throw new Error('Timed out waiting for the MCP server on port 3210.');
}

function session() {
	if (!starting) starting = ensureServerRunning().finally(() => { starting = null; });
	return starting;
}

async function forward(line) {
	for (let attempt = 0; attempt < 2; attempt++) {
		const key = await session();
		let reply;
		try {
			reply = await request('/mcp', line, key);
		} catch (error) {
			// Never replay a command that the browser may already have executed.
			if (!attempt && error.code === 'ECONNREFUSED') continue;
			throw error;
		}
		if (!attempt && (reply.status === 503 || reply.status === 403)) continue;
		if (reply.status === 202) return;
		if (reply.status !== 200) throw new Error(`MCP HTTP ${reply.status}: ${reply.text}`);
		process.stdout.write(JSON.stringify(JSON.parse(reply.text)) + '\n');
		return;
	}
}

async function handleLine(line) {
	if (!line.trim()) return;
	let message;
	try {
		message = JSON.parse(line);
		await forward(line);
	} catch (error) {
		if (message && !Object.hasOwn(message, 'id')) {
			process.stderr.write(`[MCP] ${error.message}\n`);
			return;
		}
		process.stdout.write(JSON.stringify({
			jsonrpc: '2.0', id: message?.id ?? null,
			error: { code: message === undefined ? -32700 : -32603, message: error.message }
		}) + '\n');
	}
}

async function main() {
	if (process.argv.length > 2 && process.argv[2] !== '--mcp') throw new Error('Usage: node launcher.js --mcp');
	const input = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
	const startup = session().catch(error => {
		process.stderr.write(`[MCP] ${error.message}\n`);
	});
	const pending = new Set();
	for await (const line of input) {
		const task = handleLine(line);
		pending.add(task);
		task.finally(() => pending.delete(task));
	}
	await Promise.allSettled([startup, ...pending]);
	standalone?.close();
}

main().catch(error => {
	process.stderr.write(`[MCP] ${error.message}\n`);
	standalone?.close();
	process.exitCode = 1;
});
