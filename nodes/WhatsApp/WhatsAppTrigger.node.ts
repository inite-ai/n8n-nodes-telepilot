import 'reflect-metadata';
import {
	IDataObject,
	INodeType,
	INodeTypeDescription,
	ITriggerFunctions,
	ITriggerResponse,
} from 'n8n-workflow';
import { Container } from 'typedi';
import { BaileysConnectionManager, WhatsAppAuthState } from './BaileysConnectionManager';

const debug = require('debug')('whatsapp-trigger');

function serializeMessage(msg: any): any {
	if (!msg) return null;
	const key = msg.key;
	const from = key?.remoteJid || key?.fromMe ? 'me' : key?.participant;
	const text =
		msg.message?.conversation ||
		msg.message?.extendedTextMessage?.text ||
		msg.message?.imageMessage?.caption ||
		msg.message?.videoMessage?.caption ||
		'';
	return {
		id: key?.id,
		from,
		remoteJid: key?.remoteJid,
		fromMe: key?.fromMe,
		text,
		timestamp: msg.messageTimestamp,
		pushName: msg.pushName,
	};
}

export class WhatsAppTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'inite connect - WhatsApp Trigger',
		name: 'whatsAppTrigger',
		icon: 'file:WhatsApp.svg',
		group: ['trigger'],
		version: 1,
		description: 'inite n8n connect - WhatsApp event listener',
		defaults: { name: 'WhatsApp Trigger' },
		inputs: [],
		// @ts-ignore
		outputs: ['main'],
		credentials: [{ name: 'whatsAppConnect', required: true }],
		properties: [
			{
				displayName: 'Events',
				name: 'events',
				type: 'multiOptions',
				options: [
					{ name: 'New Message', value: 'messages.upsert' },
					{ name: 'All', value: '*' },
				],
				default: ['messages.upsert'],
			},
		],
	};

	async trigger(this: ITriggerFunctions): Promise<ITriggerResponse> {
		const credentials = await this.getCredentials('whatsAppConnect');
		const sessionId = (credentials?.sessionId as string) || 'default';
		const bm = Container.get(BaileysConnectionManager);
		const events = this.getNodeParameter('events', '') as string[];

		const session = await bm.getOrCreateSession(sessionId);
		const sock = session.sock;

		if (session.authState !== WhatsAppAuthState.WAIT_READY) {
			this.emit([
				this.helpers.returnJsonArray([
					{
						text: 'WhatsApp not logged in. Connect ChatTrigger with WhatsApp Login node and send /start to scan QR.',
						url: 'https://inite.ai',
					},
				]),
			]);
			return {
				closeFunction: async () => {},
				manualTriggerFunction: async () => {},
			};
		}

		const _emit = (data: IDataObject) => {
			this.emit([this.helpers.returnJsonArray([data])]);
		};

		const handleMessages = (upsert: any) => {
			if (upsert.type !== 'notify') return;
			for (const msg of upsert.messages || []) {
				if (events.includes('*') || events.includes('messages.upsert')) {
					_emit({
						_: 'NewMessage',
						message: serializeMessage(msg),
					});
				}
			}
		};

		sock.ev.on('messages.upsert', handleMessages);

		const closeFunction = async () => {
			sock.ev.off('messages.upsert', handleMessages);
			debug('WhatsApp trigger closed');
		};

		const manualTriggerFunction = async () => {
			await new Promise<void>((resolve, reject) => {
				const timeout = setTimeout(() => {
					sock.ev.off('messages.upsert', manualHandler);
					reject(new Error('No message received within 30 seconds'));
				}, 30000);
				const manualHandler = (upsert: any) => {
					if (upsert.type === 'notify' && (events.includes('*') || events.includes('messages.upsert'))) {
						for (const msg of upsert.messages || []) {
							clearTimeout(timeout);
							sock.ev.off('messages.upsert', manualHandler);
							_emit({ _: 'NewMessage', message: serializeMessage(msg) });
							resolve();
							return;
						}
					}
				};
				sock.ev.on('messages.upsert', manualHandler);
			});
		};

		return { closeFunction, manualTriggerFunction };
	}
}
