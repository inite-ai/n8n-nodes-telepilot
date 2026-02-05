import 'reflect-metadata';
import { Service } from 'typedi';
import makeWASocket, {
	DisconnectReason,
	fetchLatestBaileysVersion,
	useMultiFileAuthState,
	WASocket,
} from '@whiskeysockets/baileys';
import QRCode from 'qrcode';
import P from 'pino';
import * as fs from 'fs/promises';
import * as path from 'path';

const debug = require('debug')('whatsapp-cm');

export enum WhatsAppAuthState {
	NO_CONNECTION = 'NO_CONNECTION',
	WAIT_QR = 'WAIT_QR',
	WAIT_READY = 'WAIT_READY',
	WAIT_CLOSED = 'WAIT_CLOSED',
}

interface WhatsAppSession {
	sock: WASocket;
	authState: WhatsAppAuthState;
	sessionId: string;
	authDir: string;
	pendingQr?: string;
	onQr?: (qrBase64: string) => void;
}

const SESSIONS_BASE = process.env.HOME + '/.n8n/nodes/node_modules/@inite/n8n-nodes-connect/whatsapp_sessions';

@Service()
export class BaileysConnectionManager {
	private sessions: Record<string, WhatsAppSession> = {};
	private logger = P({ level: 'silent' });

	private getAuthDir(sessionId: string): string {
		const safe = sessionId.replace(/[^a-zA-Z0-9_-]/g, '_');
		return path.join(SESSIONS_BASE, safe);
	}

	async getOrCreateSession(
		sessionId: string,
		onQr?: (qrBase64: string) => void
	): Promise<WhatsAppSession> {
		if (this.sessions[sessionId]) {
			return this.sessions[sessionId];
		}

		const authDir = this.getAuthDir(sessionId);
		await fs.mkdir(authDir, { recursive: true });

		const { state, saveCreds } = await useMultiFileAuthState(authDir);

		const { version } = await fetchLatestBaileysVersion();

		const sock = makeWASocket({
			version,
			logger: this.logger,
			auth: {
				creds: state.creds,
				keys: state.keys,
			},
			generateHighQualityLinkPreview: true,
			printQRInTerminal: false,
		});

		const session: WhatsAppSession = {
			sock,
			authState: WhatsAppAuthState.NO_CONNECTION,
			sessionId,
			authDir,
			onQr,
		};
		this.sessions[sessionId] = session;

		sock.ev.on('connection.update', async (update) => {
			const { connection, lastDisconnect, qr } = update;

			if (qr && session.onQr) {
				session.authState = WhatsAppAuthState.WAIT_QR;
				session.pendingQr = qr;
				try {
					const qrBase64 = await QRCode.toDataURL(qr, { width: 400, margin: 2 });
					session.onQr(qrBase64);
				} catch (e: any) {
					debug(`QR generation error: ${e?.message}`);
				}
			}

			if (connection === 'open') {
				session.authState = WhatsAppAuthState.WAIT_READY;
				session.pendingQr = undefined;
				debug(`WhatsApp session ${sessionId} connected`);
			}

			if (connection === 'close') {
				const statusCode = (lastDisconnect?.error as any)?.output?.statusCode;
				if (statusCode === DisconnectReason.loggedOut) {
					session.authState = WhatsAppAuthState.NO_CONNECTION;
					delete this.sessions[sessionId];
					debug(`WhatsApp session ${sessionId} logged out`);
				} else if (statusCode !== DisconnectReason.connectionClosed) {
					session.authState = WhatsAppAuthState.NO_CONNECTION;
					debug(`WhatsApp disconnect: ${statusCode}`);
				}
			}
		});

		sock.ev.on('creds.update', saveCreds);

		return session;
	}

	async getSession(sessionId: string): Promise<WhatsAppSession | undefined> {
		return this.sessions[sessionId];
	}

	async getAuthState(sessionId: string): Promise<WhatsAppAuthState> {
		const session = this.sessions[sessionId];
		return session?.authState ?? WhatsAppAuthState.NO_CONNECTION;
	}

	async requestQr(sessionId: string, onQr: (qrBase64: string) => void): Promise<{ qr?: string; state: WhatsAppAuthState }> {
		const session = await this.getOrCreateSession(sessionId, onQr);
		session.onQr = onQr;

		if (session.authState === WhatsAppAuthState.WAIT_READY) {
			return { state: WhatsAppAuthState.WAIT_READY };
		}

		if (session.pendingQr) {
			try {
				const qrBase64 = await QRCode.toDataURL(session.pendingQr, { width: 400, margin: 2 });
				return { qr: qrBase64, state: session.authState };
			} catch {
				return { state: session.authState };
			}
		}

		return { state: session.authState };
	}

	async closeSession(sessionId: string): Promise<void> {
		const session = this.sessions[sessionId];
		if (session?.sock) {
			await session.sock.logout();
			delete this.sessions[sessionId];
		}
	}

	async deleteSession(sessionId: string): Promise<void> {
		await this.closeSession(sessionId);
		const authDir = this.getAuthDir(sessionId);
		try {
			await fs.rm(authDir, { recursive: true });
		} catch (e: any) {
			debug(`Error deleting session dir: ${e?.message}`);
		}
	}

	getSocket(sessionId: string): WASocket | undefined {
		return this.sessions[sessionId]?.sock;
	}
}
