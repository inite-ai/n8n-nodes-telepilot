import 'reflect-metadata';
import { Service } from 'typedi';
import { TelegramClient } from 'telegram';
import { StringSession } from 'telegram/sessions';
import { Api } from 'telegram/tl';

const debug = require('debug')('telepilot-cm')

const fs = require('fs/promises');
const path = require('path');

export enum TelepilotAuthState {
	NO_CONNECTION = "NO_CONNECTION",
	WAIT_PHONE_NUMBER = "WAIT_PHONE_NUMBER",
	WAIT_CODE = "WAIT_CODE",
	WAIT_PASSWORD = "WAIT_PASSWORD",
	WAIT_READY = "WAIT_READY",
	WAIT_CLOSED = "WAIT_CLOSED"
}

// Define the session data structure for persistence
interface StoredSessionData {
	apiId: number;
	phoneNumber: string;
	authState: TelepilotAuthState;
	lastUsed: number;  // timestamp
	sessionString?: string; // GramJS session string
}

class ClientSession {
	client: TelegramClient;
	authState: TelepilotAuthState;
	phoneNumber: string;
	pendingCode?: string; // Store phoneCodeHash for auth flow

	constructor(client: TelegramClient, authState: TelepilotAuthState, phoneNumber: string) {
		this.client = client;
		this.authState = authState;
		this.phoneNumber = phoneNumber;
	}
}

export function sleep(ms: number) {
	return new Promise(resolve => setTimeout(resolve, ms));
}

@Service()
export class TelePilotNodeConnectionManager {

	private clientSessions: Record<string, ClientSession> = {}; // Key is now `${apiId}:${phoneNumber}`
	private sessionsLoaded: boolean = false; // Flag to track if sessions have been loaded

	private SESSION_STORAGE_PATH = process.env.HOME + "/.n8n/nodes/node_modules/@inite/n8n-nodes-telepilot/sessions"
	private SESSION_STATE_FILE = process.env.HOME + "/.n8n/nodes/node_modules/@inite/n8n-nodes-telepilot/sessions.json"

	constructor() {
		// Load persistent sessions on startup
		this.loadSessions();
	}

	// Helper method to generate a unique session key from apiId and phoneNumber
	private getSessionKey(apiId: number, phoneNumber: string): string {
		return `${apiId}:${phoneNumber}`;
	}

	// Get session file path for GramJS
	private getSessionFilePath(apiId: number, phoneNumber: string): string {
		const sanitizedPhone = phoneNumber.replace(/[^0-9]/g, '');
		const sessionKey = `${apiId}_${sanitizedPhone}`;
		return path.join(this.SESSION_STORAGE_PATH, `${sessionKey}.session`);
	}

	// Save session data to persistent storage
	private async saveSessions() {
		try {
			// Create sessions directory if it doesn't exist
			const sessionsDir = path.dirname(this.SESSION_STATE_FILE);
			try {
				await fs.mkdir(sessionsDir, { recursive: true });
			} catch (err) {
				// Ignore directory already exists error
				debug(`Directory creation error (may already exist): ${err.message}`);
			}

			// Create sessions storage directory
			try {
				await fs.mkdir(this.SESSION_STORAGE_PATH, { recursive: true });
			} catch (err) {
				debug(`Session storage directory creation error: ${err.message}`);
			}

			// Create a storable version of the sessions (without client objects)
			const sessions: Record<string, StoredSessionData> = {};

			for (const [key, session] of Object.entries(this.clientSessions)) {
				const [apiId, phoneNumber] = key.split(':');

				// Only persist sessions that are in READY state
				if (session.authState === TelepilotAuthState.WAIT_READY) {
					// Save GramJS session string if available
					let sessionString: string | undefined;
					try {
						if (session.client.session && typeof session.client.session.save === 'function') {
							const saved = session.client.session.save();
							sessionString = typeof saved === 'string' ? saved : String(saved);
						}
					} catch (e: any) {
						debug(`Error saving session string for ${key}: ${e.message}`);
					}

					sessions[key] = {
						apiId: parseInt(apiId, 10),
						phoneNumber,
						authState: session.authState,
						lastUsed: Date.now(),
						sessionString
					};
				}
			}

			// Write to file
			await fs.writeFile(this.SESSION_STATE_FILE, JSON.stringify(sessions, null, 2));
			debug(`Sessions saved to ${this.SESSION_STATE_FILE}`);
		} catch (err) {
			debug(`Error saving sessions: ${err.message}`);
		}
	}

	// Load session data from persistent storage
	private async loadSessions() {
		if (this.sessionsLoaded) {
			return; // Don't load sessions multiple times
		}

		try {
			// Check if sessions file exists
			try {
				await fs.access(this.SESSION_STATE_FILE);
			} catch (err) {
				debug(`No session file found at ${this.SESSION_STATE_FILE}`);
				this.sessionsLoaded = true;
				return;
			}

			// Read and parse sessions file
			const data = await fs.readFile(this.SESSION_STATE_FILE, 'utf8');
			const sessions = JSON.parse(data) as Record<string, StoredSessionData>;
			debug(`Loaded ${Object.keys(sessions).length} sessions from file`);

			// Nothing to do if no sessions
			if (Object.keys(sessions).length === 0) {
				this.sessionsLoaded = true;
				return;
			}

			// Create session entries for each loaded session
			for (const [key, sessionData] of Object.entries(sessions)) {
				// Only restore sessions that were in READY state
				if (sessionData.authState === TelepilotAuthState.WAIT_READY) {
					debug(`Found saved session for ${key}, will restore on demand`);
					// We don't create the client here, but mark that we have session data
					// The client will be created when needed in restoreSession
				}
			}

			debug('Loaded session data, will initialize connections as needed');
			this.sessionsLoaded = true;
		} catch (err) {
			debug(`Error loading sessions: ${err.message}`);
			this.sessionsLoaded = true;
		}
	}

	// Ensure sessions are loaded before any operation
	private async ensureSessionsLoaded() {
		if (!this.sessionsLoaded) {
			await this.loadSessions();
		}
	}

	// This method attempts to restore a session
	private async restoreSession(apiId: number | string, apiHash: string, phoneNumber: string): Promise<boolean> {
		// Ensure apiId is a number
		const numericApiId = typeof apiId === 'string' ? parseInt(apiId, 10) : apiId;
		
		const sessionKey = this.getSessionKey(numericApiId, phoneNumber);
		debug(`Attempting to restore session for ${sessionKey}`);

		try {
			// Try to load session string from file
			const sessionFilePath = this.getSessionFilePath(numericApiId, phoneNumber);
			let sessionString = '';

			try {
				const sessionData = await fs.readFile(this.SESSION_STATE_FILE, 'utf8');
				const sessions = JSON.parse(sessionData) as Record<string, StoredSessionData>;
				if (sessions[sessionKey] && sessions[sessionKey].sessionString) {
					sessionString = sessions[sessionKey].sessionString!;
				} else {
					// Try to read from .session file
					try {
						sessionString = await fs.readFile(sessionFilePath, 'utf8');
					} catch (e) {
						debug(`No session file found at ${sessionFilePath}, will create new session`);
					}
				}
			} catch (e) {
				debug(`Error reading session data: ${e.message}`);
			}

			// Create StringSession
			const stringSession = new StringSession(sessionString);

			// Create TelegramClient
			const client = new TelegramClient(stringSession, numericApiId, apiHash, {
				connectionRetries: 5,
			});

			// Create and store session
			const session = new ClientSession(client, TelepilotAuthState.NO_CONNECTION, phoneNumber);
			this.clientSessions[sessionKey] = session;

			// Try to connect and check if already authorized
			try {
				await client.connect();
				if (await client.checkAuthorization()) {
					session.authState = TelepilotAuthState.WAIT_READY;
					debug(`Session ${sessionKey} restored and authorized`);
					await this.saveSessions();
					return true;
				} else {
					session.authState = TelepilotAuthState.WAIT_PHONE_NUMBER;
					debug(`Session ${sessionKey} restored but not authorized`);
					return true;
				}
			} catch (e) {
				debug(`Error connecting client for ${sessionKey}: ${e.message}`);
				session.authState = TelepilotAuthState.WAIT_PHONE_NUMBER;
				return true; // Return true to allow auth flow
			}
		} catch (err) {
			debug(`Failed to restore session for ${sessionKey}: ${err.message}`);
			return false;
		}
	}

	async closeLocalSession(apiId: number, phoneNumber: string) {
		debug("closeLocalSession apiId:" + apiId + ", phoneNumber:" + phoneNumber);
		const sessionKey = this.getSessionKey(apiId, phoneNumber);
		let clients_keys = Object.keys(this.clientSessions);
		if (!clients_keys.includes(sessionKey) || this.clientSessions[sessionKey] === undefined) {
			throw new Error("You need to login first, please check our guide at https://telepilot.co/login-howto")
		}
		const clientSession = this.clientSessions[sessionKey];

		try {
			// Properly disconnect the client
			if (clientSession.client.connected) {
				await clientSession.client.disconnect();
			}
		} catch (e) {
			debug("Error during client disconnect:", e);
		}

		delete this.clientSessions[sessionKey];

		// Update persistent sessions
		await this.saveSessions();

		debug(Object.keys(this.clientSessions));
		return true;
	}

	async deleteLocalInstance(apiId: number, phoneNumber: string): Promise<Record<string, string>> {
		const sessionKey = this.getSessionKey(apiId, phoneNumber);
		let clients_keys = Object.keys(this.clientSessions);
		if (!clients_keys.includes(sessionKey) || this.clientSessions[sessionKey] === undefined) {
			// If session doesn't exist, still attempt to remove files just in case
			debug(`Session ${sessionKey} not found for deletion, attempting file cleanup anyway.`);
		} else {
			const clientSession = this.clientSessions[sessionKey];
			try {
				// Disconnect the specific client properly
				debug(`Disconnecting client for session ${sessionKey}`);
				if (clientSession.client.connected) {
					await clientSession.client.disconnect();
				}
				debug(`Client disconnected for session ${sessionKey}`);
			} catch (e) {
				debug(`Error disconnecting client for session ${sessionKey} (might be already disconnected):`, e);
			}
			// Remove session from map
			delete this.clientSessions[sessionKey];
			debug(`Removed session ${sessionKey} from map.`);
		}

		let result: Record<string, string> = {}
		const removeFile = async (filePath: string) => {
			try {
				debug(`Attempting to remove file: ${filePath}`);
				await fs.unlink(filePath);
				debug(`Successfully removed file: ${filePath}`);
			} catch (e: any) {
				if (e.code === 'ENOENT') {
					debug(`File not found, skipping removal: ${filePath}`);
				} else {
					debug(`Error removing file ${filePath}:`, e);
				}
			}
		}

		// Remove session file
		const sessionFilePath = this.getSessionFilePath(apiId, phoneNumber);
		await removeFile(sessionFilePath);
		result["session_file"] = `Attempted removal of ${sessionFilePath}`;

		// Update persistent sessions
		await this.saveSessions();

		debug(`Local instance cleanup finished for ${sessionKey}.`);

		return result;
	}

	async clientLoginWithPhoneNumber(apiId: number, apiHash: string, phone_number: string): Promise<string> {
		debug("clientLoginWithPhoneNumber");
		const sessionKey = this.getSessionKey(apiId, phone_number);
		let clientSession = this.clientSessions[sessionKey];

		if (!clientSession) {
			throw new Error("Client session not found. Please initialize first.");
		}

		debug("clientLoginWithPhoneNumber.authState:" + clientSession.authState);
		if (clientSession.authState == TelepilotAuthState.WAIT_PHONE_NUMBER || clientSession.authState == TelepilotAuthState.NO_CONNECTION) {
			try {
				// Connect if not connected
				if (!clientSession.client.connected) {
					await clientSession.client.connect();
				}

				// Start authentication flow - this will send code
				const result = await clientSession.client.sendCode({
					apiId,
					apiHash,
				}, phone_number);

				clientSession.authState = TelepilotAuthState.WAIT_CODE;
				clientSession.pendingCode = result.phoneCodeHash;
				debug("Code sent, waiting for code input");
				return "Code sent";
			} catch (e: any) {
				debug(`Error sending code: ${e.message}`);
				throw e;
			}
		}
		return "";
	}

	async clientLoginSendAuthenticationCode(apiId: number, code: string, phoneNumber: string): Promise<string> {
		debug("clientLoginSendAuthenticationCode");
		const sessionKey = this.getSessionKey(apiId, phoneNumber);
		let clientSession = this.clientSessions[sessionKey];

		if (!clientSession) {
			throw new Error("Client session not found. Please initialize first.");
		}

		if (!clientSession.pendingCode) {
			throw new Error("No pending code. Please request code first.");
		}

		try {
			// Sign in with code
			const result = await clientSession.client.invoke(
				new Api.auth.SignIn({
					phoneNumber: phoneNumber,
					phoneCodeHash: clientSession.pendingCode,
					phoneCode: code,
				})
			);

			// Check if password is required
			if (result instanceof Api.auth.AuthorizationSignUpRequired) {
				throw new Error("Registration required");
			}

			// Check if 2FA is required
			if (result instanceof Api.auth.Authorization) {
				// Successfully authenticated
				clientSession.authState = TelepilotAuthState.WAIT_READY;
				clientSession.pendingCode = undefined;
				await this.saveSessions();

				// Save session string to file
				const sessionFilePath = this.getSessionFilePath(apiId, phoneNumber);
				const saved = clientSession.client.session.save();
				const sessionString = typeof saved === 'string' ? saved : String(saved);
				await fs.writeFile(sessionFilePath, sessionString);

				debug("Authentication successful");
				return "Authentication successful";
			} else {
				throw new Error("Unexpected authentication result");
			}
		} catch (e: any) {
			debug(`Error during sign in: ${e.message}`);
			if (e.message && (e.message.includes('password') || e.message.includes('PASSWORD'))) {
				clientSession.authState = TelepilotAuthState.WAIT_PASSWORD;
			} else if (e.errorMessage && e.errorMessage.includes('PASSWORD')) {
				clientSession.authState = TelepilotAuthState.WAIT_PASSWORD;
			}
			throw e;
		}
	}

	async clientLoginSendAuthenticationPassword(apiId: number, password: string, phoneNumber: string): Promise<string> {
		debug("clientLoginSendAuthenticationPassword");
		const sessionKey = this.getSessionKey(apiId, phoneNumber);
		let clientSession = this.clientSessions[sessionKey];

		if (!clientSession) {
			throw new Error("Client session not found. Please initialize first.");
		}

		if (!clientSession.pendingCode) {
			throw new Error("No pending code. Please request code first.");
		}

		try {
			// Sign in with password (2FA)
			// In GramJS, CheckPassword requires InputCheckPasswordSRP which needs SRP computation
			// For simplicity, we'll use a workaround - this may need to be improved
			// The proper way would be to compute SRP hash, but for now we'll try direct password
			// Note: This is a simplified implementation
			// Get password info to check if 2FA is enabled
			await clientSession.client.invoke(new Api.account.GetPassword());
			
			// Use the password directly - GramJS client should handle SRP internally when using signInUser
			// But since we're using invoke directly, we need to compute it properly
			// For now, throw an error indicating 2FA needs proper implementation
			// TODO: Implement proper SRP computation for 2FA password authentication
			throw new Error("2FA password authentication requires proper SRP computation. Please use GramJS client.signInUser() method instead.");
		} catch (e: any) {
			debug(`Error during password sign in: ${e.message}`);
			throw e;
		}
	}

	async createClientSetAuthHandlerForPhoneNumberLogin(apiId: number, apiHash: string, phoneNumber: string): Promise<ClientSession> {
		const sessionKey = this.getSessionKey(apiId, phoneNumber);

		// Ensure sessions are loaded
		await this.ensureSessionsLoaded();

		// Check if we already have this session
		if (this.clientSessions[sessionKey] === undefined) {
			// Try to restore session from saved data
			const sessionRestored = await this.restoreSession(apiId, apiHash, phoneNumber);

			// If session couldn't be restored, initialize a new one
			if (!sessionRestored) {
				debug(`Creating new client session for ${sessionKey}`);
				const client = await this.initClient(apiId, apiHash, phoneNumber);
				let clientSession = new ClientSession(client, TelepilotAuthState.NO_CONNECTION, phoneNumber);
				this.clientSessions[sessionKey] = clientSession;
			}
		}

		// Ensure client is connected
		const clientSession = this.clientSessions[sessionKey];
		if (!clientSession.client.connected) {
			try {
				await clientSession.client.connect();
				// Check authorization status
				if (await clientSession.client.checkAuthorization()) {
					clientSession.authState = TelepilotAuthState.WAIT_READY;
					await this.saveSessions();
				} else {
					clientSession.authState = TelepilotAuthState.WAIT_PHONE_NUMBER;
				}
			} catch (e) {
				debug(`Error connecting client: ${e.message}`);
				clientSession.authState = TelepilotAuthState.WAIT_PHONE_NUMBER;
			}
		}

		await sleep(500);
		return clientSession;
	}

	private async initClient(apiId: number | string, apiHash: string, phoneNumber: string): Promise<TelegramClient> {
		// Ensure apiId is a number
		const numericApiId = typeof apiId === 'string' ? parseInt(apiId, 10) : apiId;
		
		const sessionKey = this.getSessionKey(numericApiId, phoneNumber);
		let clients_keys = Object.keys(this.clientSessions);

		if (!clients_keys.includes(sessionKey) || this.clientSessions[sessionKey] === undefined) {
			try {
				debug(`Creating new GramJS client for session: ${sessionKey}`);

				// Try to load existing session string
				const sessionFilePath = this.getSessionFilePath(numericApiId, phoneNumber);
				let sessionString = '';

				// Try to read from file
				try {
					sessionString = await fs.readFile(sessionFilePath, 'utf8');
					debug(`Loaded existing session from ${sessionFilePath}`);
				} catch (e: any) {
					// File doesn't exist, will create new session
					debug(`No existing session file for ${sessionKey}, creating new session`);
				}

				const stringSession = new StringSession(sessionString);

				return new TelegramClient(stringSession, numericApiId, apiHash, {
					connectionRetries: 5,
				});
			} catch (e: any) {
				debug(`Error creating GramJS client for session ${sessionKey}:`, e.message);
				throw e;
			}
		} else {
			debug(`Reusing existing client for session ${sessionKey}`);
			return this.clientSessions[sessionKey].client;
		}
	}

	markClientAsClosed(apiId: number, phoneNumber: string) {
		const sessionKey = this.getSessionKey(apiId, phoneNumber);
		if (this.clientSessions[sessionKey] !== undefined) {
			delete this.clientSessions[sessionKey];
			// Update persistent sessions
			this.saveSessions();
		}
	}

	async getAuthStateForCredential(apiId: number, phoneNumber: string) {
		// Ensure sessions are loaded
		await this.ensureSessionsLoaded();

		const sessionKey = this.getSessionKey(apiId, phoneNumber);
		if (this.clientSessions[sessionKey] === undefined) {
			// If no session exists, return NO_CONNECTION
			return TelepilotAuthState.NO_CONNECTION;
		} else {
			const clientSession = this.clientSessions[sessionKey];
			// Check actual connection status
			if (clientSession.client.connected) {
				try {
					const isAuthorized = await clientSession.client.checkAuthorization();
					if (isAuthorized && clientSession.authState !== TelepilotAuthState.WAIT_READY) {
						clientSession.authState = TelepilotAuthState.WAIT_READY;
						await this.saveSessions();
					}
				} catch (e) {
					debug(`Error checking authorization: ${e.message}`);
				}
			}
			return clientSession.authState;
		}
	}

	getAllClientSessions() {
		return Object.entries(this.clientSessions).map(([key, value]) => {
			return {
				apiId: key.split(':')[0],
				phoneNumber: key.split(':')[1],
				authState: value.authState
			};
		});
	}
}
