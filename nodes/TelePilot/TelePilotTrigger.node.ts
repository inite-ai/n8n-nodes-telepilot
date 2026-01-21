import { Container } from 'typedi';

import {
	IDataObject,
	INodeType,
	INodeTypeDescription, ITriggerFunctions, ITriggerResponse
} from 'n8n-workflow';

const debug = require('debug')('telepilot-trigger')

import {TelePilotNodeConnectionManager, TelepilotAuthState} from "./TelePilotNodeConnectionManager";
import { TelegramClient } from 'telegram';
import { NewMessage, NewMessageEvent } from 'telegram/events';

// Helper function to serialize GramJS objects
function serializeGramJSObject(obj: any): any {
	if (obj === null || obj === undefined) {
		return obj;
	}
	
	// Handle primitives
	if (typeof obj === 'string' || typeof obj === 'number' || typeof obj === 'boolean') {
		return obj;
	}
	
	// Handle BigInt
	if (typeof obj === 'bigint') {
		return obj.toString();
	}
	
	// Handle Buffer
	if (Buffer.isBuffer(obj)) {
		return obj.toString('base64');
	}
	
	// Handle arrays
	if (Array.isArray(obj)) {
		return obj.map(serializeGramJSObject);
	}
	
	// For GramJS objects with toJSON, use it
	if (obj && typeof obj === 'object' && typeof obj.toJSON === 'function') {
		try {
			const json = obj.toJSON();
			// Recursively serialize the result in case it has nested objects
			return serializeGramJSObject(json);
		} catch (e) {
			// If toJSON fails, fall through to manual serialization
		}
	}
	
	// For plain objects, serialize properties
	if (obj && typeof obj === 'object') {
		const result: any = {};
		for (const key in obj) {
			if (obj.hasOwnProperty(key)) {
				try {
					const value = obj[key];
					// Skip functions
					if (typeof value === 'function') {
						continue;
					}
					result[key] = serializeGramJSObject(value);
				} catch (e) {
					// Skip properties that throw errors
					continue;
				}
			}
		}
		return result;
	}
	
	return obj;
}


export class TelePilotTrigger implements INodeType {
	description: INodeTypeDescription = {
		// Basic node details will go here
		displayName: 'Telegram CoPilot Trigger',
		name: 'telePilotTrigger',
		icon: 'file:TelePilot.svg',
		group: ['trigger'],
		version: 1,
		description: 'Your Personal Telegram CoPilot Listener',
		defaults: {
			name: 'TelePilot Trigger',
		},
		inputs: [],
		// @ts-ignore
		outputs: ['main'],
		credentials: [
			{
				name: 'telePilotApi',
				required: true,
			},
		],
		properties: [
			{
				displayName: 'Events',
				name: 'events',
				type: 'multiOptions',
				options: [
					{
						name: '*',
						value: '*',
					},
					{
						name: 'Chat Action',
						value: 'ChatAction',
					},
					{
						name: 'Message Deleted',
						value: 'MessageDeleted',
					},
					{
						name: 'Message Edited',
						value: 'MessageEdited',
					},
					{
						name: 'New Message',
						value: 'NewMessage',
					},
					{
						name: 'User Status',
						value: 'UserStatus',
					},
				],
				default: ['NewMessage'],
			},
		],
	};
	// The execute method will go here


	async trigger(this: ITriggerFunctions): Promise<ITriggerResponse> {
		const credentials = await this.getCredentials('telePilotApi');

		const cM = Container.get(TelePilotNodeConnectionManager)

		let client: TelegramClient;
		const clientSession = await cM.createClientSetAuthHandlerForPhoneNumberLogin(
			credentials?.apiId as number,
			credentials?.apiHash as string,
			credentials?.phoneNumber as string,
		);
		debug("trigger.clientSession.authState: " + clientSession.authState)
		if (clientSession.authState != TelepilotAuthState.WAIT_READY) {
			await cM.closeLocalSession(credentials?.apiId as number, credentials?.phoneNumber as string)
			this.emit([this.helpers.returnJsonArray([{a: "Telegram account not logged in. " +
				"Please use ChatTrigger node together with loginWithPhoneNumber action. " +
				"Please check our guide at https://telepilot.co/login-howto"}])])
		}

		client = clientSession.client as TelegramClient;

		const updateEventsArray = this.getNodeParameter('events', '') as string[];

		const _emit = (data: IDataObject) => {
			this.emit([this.helpers.returnJsonArray([data])]);
		}

		// Handler for new messages
		const newMessageEvent = new NewMessage({});
		const messageHandler = async (event: NewMessageEvent) => {
			if (updateEventsArray.includes('*') || updateEventsArray.includes('NewMessage')) {
				debug('Got new message: ' + JSON.stringify(event.message, null, 2));
				let chatData = null;
				if (event.message.chatId) {
					try {
						const chat = await client.getEntity(event.message.chatId);
						chatData = serializeGramJSObject(chat);
					} catch (e) {
						debug(`Error getting chat entity: ${e}`);
					}
				}
				_emit({
					_: 'NewMessage',
					message: serializeGramJSObject(event.message),
					chat: chatData,
				});
			}
		}

		if (this.getMode() !== 'manual') {
			client.addEventHandler(messageHandler, newMessageEvent);
		}

		async function closeFunction() {
			debug('closeFunction(' + updateEventsArray + ')');
			client.removeEventHandler(messageHandler, newMessageEvent);
		}

		const manualTriggerFunction = async () => {
			await new Promise((resolve, reject) => {
				const timeoutHandler = setTimeout(() => {
					reject(
						new Error(
							'Aborted, no message received within 30secs. This 30sec timeout is only set for "manually triggered execution". Active Workflows will listen indefinitely.',
						),
					);
				}, 30000);

				const manualEvent = new NewMessage({});
				const _listener2 = async (event: NewMessageEvent) => {
					if (updateEventsArray.includes('*') || updateEventsArray.includes('NewMessage')) {
						debug('Got update in manual: ' + JSON.stringify(event.message, null, 2));
						let chatData = null;
						if (event.message.chatId) {
							try {
								const chat = await client.getEntity(event.message.chatId);
								chatData = serializeGramJSObject(chat);
							} catch (e) {
								debug(`Error getting chat entity: ${e}`);
							}
						}
						_emit({
							_: 'NewMessage',
							message: serializeGramJSObject(event.message),
							chat: chatData,
						});

						clearTimeout(timeoutHandler);
						client.removeEventHandler(_listener2, manualEvent);
						resolve(true);
					}
				}
				client.addEventHandler(_listener2, manualEvent);
			});
		};

		return {
			closeFunction,
			manualTriggerFunction,
		};
	}
}

// Export removed - n8n handles exports automatically
