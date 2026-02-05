import 'reflect-metadata';
import {
	IExecuteFunctions,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
	NodeOperationError,
} from 'n8n-workflow';
import { Container } from 'typedi';
import { BaileysConnectionManager, WhatsAppAuthState } from './BaileysConnectionManager';
import {
	whatsAppResources,
	whatsAppLoginOperations,
	whatsAppMessageOperations,
	whatsAppChatOperations,
	variableChatId,
	variableMessageText,
	variableImagePath,
	variableFilePath,
	variableCaption,
} from './WhatsAppConnect.common';
import * as fs from 'fs';

const debug = require('debug')('whatsapp-node');

function normalizeJid(jid: string): string {
	if (!jid.includes('@')) {
		return jid.includes('-') ? `${jid}@g.us` : `${jid}@s.whatsapp.net`;
	}
	return jid;
}

export class WhatsAppConnect implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'inite connect - WhatsApp',
		name: 'whatsAppConnect',
		icon: 'file:WhatsApp.svg',
		group: ['transform'],
		version: 1,
		description: 'inite n8n connect - WhatsApp integration via Baileys',
		defaults: { name: 'WhatsApp' },
		credentials: [{ name: 'whatsAppConnect', required: true }],
		// @ts-ignore
		inputs: ['main'],
		// @ts-ignore
		outputs: ['main'],
		properties: [
			whatsAppResources,
			whatsAppLoginOperations,
			whatsAppMessageOperations,
			whatsAppChatOperations,
			variableChatId,
			variableMessageText,
			variableImagePath,
			variableFilePath,
			variableCaption,
		],
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const returnData: any[] = [];
		const resource = this.getNodeParameter('resource', 0) as string;
		const operation = this.getNodeParameter('operation', 0) as string;
		const credentials = await this.getCredentials('whatsAppConnect');
		const sessionId = (credentials?.sessionId as string) || 'default';
		const bm = Container.get(BaileysConnectionManager);

		const helpText = () =>
			'Commands: /start - show QR for login, /stop - close session, /clear - delete session, /help, /stat';

		if (resource === 'login') {
			if (operation === 'login') {
				const items = this.getInputData();
				const message = items[0]?.json?.['chatInput'] as string | undefined;

				if (!message) {
					returnData.push({
						text: 'Connect ChatTrigger to this node. Send /start to get QR code for WhatsApp login.',
						doc: 'https://inite.ai',
					});
					return [this.helpers.returnJsonArray(returnData)];
				}

				if (message.startsWith('/')) {
					switch (message) {
						case '/start': {
							const authState = await bm.getAuthState(sessionId);
							if (authState === WhatsAppAuthState.WAIT_READY) {
								returnData.push({ text: 'Already logged in to WhatsApp.' });
								break;
							}

							const { qr, state } = await bm.requestQr(sessionId, () => {});
							if (state === WhatsAppAuthState.WAIT_READY) {
								returnData.push({ text: 'WhatsApp connected successfully.' });
								break;
							}
							if (qr) {
								returnData.push({
									qr,
									text: 'Scan this QR code with WhatsApp (Settings > Linked Devices > Link a Device)',
								});
							} else {
								returnData.push({
									text: 'Waiting for QR... Send /start again in a few seconds.',
								});
							}
							break;
						}
						case '/stop':
							await bm.closeSession(sessionId);
							returnData.push({ text: 'WhatsApp session closed.' });
							break;
						case '/clear':
						case '/reset':
							await bm.deleteSession(sessionId);
							returnData.push({ text: 'Session deleted. Send /start to login again.' });
							break;
						case '/help':
							returnData.push({ text: helpText() });
							break;
						case '/stat':
							const state = await bm.getAuthState(sessionId);
							returnData.push({ sessionId, authState: state });
							break;
						default:
							returnData.push({ text: 'Unknown command. ' + helpText() });
					}
				} else {
					const state = await bm.getAuthState(sessionId);
					if (state === WhatsAppAuthState.WAIT_READY) {
						returnData.push({ text: 'Already logged in.' });
					} else {
						returnData.push({ text: 'Send /start to login with QR code.' });
					}
				}
			} else if (operation === 'closeSession') {
				await bm.closeSession(sessionId);
				returnData.push({ text: 'Session closed.' });
			} else if (operation === 'deleteSession') {
				await bm.deleteSession(sessionId);
				returnData.push({ text: 'Session deleted.' });
			}
		} else {
			const sock = bm.getSocket(sessionId);
			const authState = await bm.getAuthState(sessionId);

			if (authState !== WhatsAppAuthState.WAIT_READY || !sock) {
				returnData.push({
					text: 'WhatsApp not connected. Use ChatTrigger with Login operation and send /start to scan QR.',
				});
				throw new NodeOperationError(
					this.getNode(),
					'WhatsApp not logged in. Connect ChatTrigger and send /start for QR login.'
				);
			}

			try {
				if (resource === 'message') {
					const chatId = normalizeJid(this.getNodeParameter('chatId', 0) as string);
					if (operation === 'sendMessage') {
						const text = this.getNodeParameter('messageText', 0) as string;
						const result = await sock.sendMessage(chatId, { text });
						returnData.push({ success: true, messageId: result?.key?.id });
					} else if (operation === 'sendImage') {
						const imagePath = this.getNodeParameter('imagePath', 0) as string;
						const caption = (this.getNodeParameter('caption', 0) as string) || undefined;
						if (!fs.existsSync(imagePath)) {
							throw new NodeOperationError(this.getNode(), `File not found: ${imagePath}`);
						}
						const imageBuffer = fs.readFileSync(imagePath);
						const result = await sock.sendMessage(chatId, {
							image: imageBuffer,
							caption,
						});
						returnData.push({ success: true, messageId: result?.key?.id });
					} else if (operation === 'sendFile') {
						const filePath = this.getNodeParameter('filePath', 0) as string;
						const caption = (this.getNodeParameter('caption', 0) as string) || undefined;
						if (!fs.existsSync(filePath)) {
							throw new NodeOperationError(this.getNode(), `File not found: ${filePath}`);
						}
						const fileBuffer = fs.readFileSync(filePath);
						const fileName = filePath.split('/').pop() || 'file';
						const result = await sock.sendMessage(chatId, {
							document: fileBuffer,
							fileName,
							mimetype: 'application/octet-stream',
							caption,
						});
						returnData.push({ success: true, messageId: result?.key?.id });
					}
				} else if (resource === 'chat' && operation === 'getChats') {
					const store = (sock as any).store;
					if (store?.chats) {
						const chats = await store.chats.all();
						returnData.push(...chats.map((c: any) => ({ id: c.id, name: c.name })));
					} else {
						returnData.push({ text: 'Chat list not available. Send/receive messages first.' });
					}
				}
			} catch (e: any) {
				debug(`WhatsApp error: ${e?.message}`);
				throw new NodeOperationError(this.getNode(), e?.message || 'WhatsApp operation failed');
			}
		}

		return [this.helpers.returnJsonArray(returnData)];
	}
}
