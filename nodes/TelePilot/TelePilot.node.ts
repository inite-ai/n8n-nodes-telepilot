import 'reflect-metadata';

import {
	IExecuteFunctions,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
	NodeOperationError,
	IDataObject
} from 'n8n-workflow';
import {Container} from 'typedi';
import {sleep, TelePilotNodeConnectionManager, TelepilotAuthState} from './TelePilotNodeConnectionManager';
import { TelegramClient } from 'telegram';
import { Api } from 'telegram/tl';

import {
	operationChat,
	operationContact,
	operationFile,
	operationGroup,
	operationLogin,
	operationMessage,
	operationUser,
	optionResources,
	variable_chat_action,
	variable_chat_id,
	variable_description,
	variable_file_id,
	variable_force,
	variable_from_chat_id,
	variable_from_message_id,
	variable_is_channel,
	variable_is_marked_as_unread,
	variable_message_id,
	variable_message_ids,
	variable_messageText,
	variable_query,
	variable_remote_file_id,
	variable_reply_to_msg_id,
	variable_revoke,
	variable_supergroup_id,
	variable_title,
	variable_user_id,
	variable_user_ids,
	variable_username,
	variable_local_file_path,
	variable_photo_caption,
	variable_audio_path,
	variable_audio_file_path,
	variable_audio_caption,
	variable_file_path,
	variable_file_caption,
	variable_audio_binary_property_name,
	variable_send_as_voice
} from './common.descriptions'

const debug = require('debug')('telepilot-node');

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

export class TelePilot implements INodeType {
	description: INodeTypeDescription = {
		// Basic node details will go here
		displayName: 'Telegram CoPilot',
		name: 'telePilot',
		icon: 'file:TelePilot.svg',
		group: ['transform'],
		version: 1,
		description: 'Your Personal Telegram CoPilot',
		defaults: {
			name: 'Telegram CoPilot',
		},
		credentials: [
			{
				name: 'telePilotApi',
				required: true,
			},
		],
		// @ts-ignore
		inputs: ['main'],
		// @ts-ignore
		outputs: ['main'],
		properties: [
			optionResources,
			operationLogin,
			operationUser,
			operationContact,
			operationGroup,
			operationChat,
			operationMessage,
			operationFile,

			//Variables
			//User
			variable_user_id,
			variable_force,

			//Chat
			variable_chat_id,
			variable_from_chat_id,
			//Chat
			variable_is_marked_as_unread,
			variable_from_message_id,
			variable_message_ids,
			variable_message_id,
			variable_messageText,
			variable_local_file_path,
			variable_photo_caption,
			variable_audio_path,
			variable_audio_file_path,
			variable_audio_caption,
			variable_file_path,
			variable_file_caption,
			variable_revoke,
			variable_username,
			variable_query,
			variable_title,
			variable_description,
			variable_is_channel,
			variable_user_ids,
			variable_chat_action,

			//Variables Files
			variable_file_id,
			variable_remote_file_id,
			variable_reply_to_msg_id,

			//Variables Group
			variable_supergroup_id,
			variable_audio_binary_property_name,
			variable_send_as_voice
		],
	};
	// The execute method will go here

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const returnData = [];
		const resource = this.getNodeParameter('resource', 0) as string;
		const operation = this.getNodeParameter('operation', 0) as string;

		const credentials = await this.getCredentials('telePilotApi');
		const cM = Container.get(TelePilotNodeConnectionManager);
		// debug(cM)
		// debug(client)

		debug('Executing telePilot node, resource=' + resource + ', operation=' + operation);

		let client: TelegramClient | undefined;
		if (resource === 'login') {
			if (operation === 'login') {

				const loginWithPhoneNumberHelpCommand = () => {
					return {
						text: "Following commands are supported:\n\n" +
						"/start - start login via Phone Number and code (MFA is also supported if set)\n" +
						"/stop - terminates current ClientSession for this Credential\n" +
						"/clear - deletes local session, new login is required\n" +
						"/reset - deletes local session, new login is required\n" +
						"/cred - shows which Telegram Credential is used in this ChatTrigger (name + apiId, apiHash, phoneNumber)\n" +
						"/stat - print all open Telegram sessions"
					}
				}
				debug('loginWithPhoneNumber')
				const items = this.getInputData();
				const message = items[0].json['chatInput'] as string;
				debug("message received: " + message)
				if (message === undefined) {
					returnData.push({
						compatibility: "QR-Code login is disabled starting from version 0.3.0",
						doc: "Please connect ChatTrigger to this node and read instructions:",
						url: "https://telepilot.co/login-howto"
					});

				} else if (message.startsWith("/")) {
					switch(message) {
						case "/start":
							let authState = await cM.getAuthStateForCredential(credentials?.apiId as number, credentials?.phoneNumber as string)
							debug("loginWithPhoneNumber./start.authState: " + authState)
							if (authState == TelepilotAuthState.NO_CONNECTION) {
								await cM.createClientSetAuthHandlerForPhoneNumberLogin(
									credentials?.apiId as number,
									credentials?.apiHash as string,
									credentials?.phoneNumber as string,
								)
								authState = await cM.getAuthStateForCredential(credentials?.apiId as number, credentials?.phoneNumber as string)
								debug("loginWithPhoneNumber./start2.authState: " + authState)

								if (authState == TelepilotAuthState.WAIT_CODE) {
									returnData.push("Please provide AuthCode:");
								} else if (authState == TelepilotAuthState.WAIT_PASSWORD) {
									returnData.push("MFA Password:");
								}
							}
							switch (authState) {
								case TelepilotAuthState.WAIT_PHONE_NUMBER:
									await cM.clientLoginWithPhoneNumber(
										credentials?.apiId as number,
										credentials?.apiHash as string,
										credentials?.phoneNumber as string
									)
									await sleep(1000);
									authState = await cM.getAuthStateForCredential(credentials?.apiId as number, credentials?.phoneNumber as string)
									if (authState == TelepilotAuthState.WAIT_CODE) {
										returnData.push("Please provide AuthCode:");
									} else if (authState == TelepilotAuthState.WAIT_READY) {
										returnData.push("You have succesfully logged in. You can close this chat and start using Telepilot.");
									} else {
										returnData.push("Unexpected authState: " + authState);
									}
									break;
								case TelepilotAuthState.WAIT_READY:
									returnData.push("You are logged in with phoneNumber " + credentials?.phoneNumber);
									break;
								default:
									debug("unexpected authState=" + authState)
									returnData.push("unexpected authState=" + authState);
									break;
							}
							break;
						case "/stop":
							cM.closeLocalSession(credentials?.apiId as number, credentials?.phoneNumber as string)
							returnData.push("Telegram Account " + credentials?.phoneNumber + " disconnected.");
							break;
						case "/clear":
							cM.deleteLocalInstance(credentials?.apiId as number, credentials?.phoneNumber as string)
							returnData.push({
								text: "Telegram Account disconnected, local session has been cleared. Please login again. " +
											"Please check our guide at https://telepilot.co/login-howto"
							});
							break;
						case "/reset":
							cM.deleteLocalInstance(credentials?.apiId as number, credentials?.phoneNumber as string)
							returnData.push({
								text: "Telegram Account disconnected, local session has been reset. Please login again. " +
											"Please check our guide at https://telepilot.co/login-howto"
							});
							break;
						case "/cred":
							let credResult = credentials;
							credResult.apiHash = "[DELETED]"
							returnData.push(credResult)
							break;
						case "/help":
							returnData.push(loginWithPhoneNumberHelpCommand());
							break;
						case "/stat":
							returnData.push(cM.getAllClientSessions());
							break;
						default:
							returnData.push("Command not supported." + loginWithPhoneNumberHelpCommand());
							break;
					}
				} else {
					let authState = await cM.getAuthStateForCredential(credentials?.apiId as number, credentials?.phoneNumber as string)
					debug("loginWithPhoneNumber.authState: " + authState)
					switch (authState) {
						case TelepilotAuthState.NO_CONNECTION:
							returnData.push({
								text: "Unexpected command. Please refer to https://telepilot.co/login-howto or try /help command\n"
							});
							break;
						case TelepilotAuthState.WAIT_CODE:
							const code = message;
							await cM.clientLoginSendAuthenticationCode(
								credentials?.apiId as number,
								code,
								credentials?.phoneNumber as string
							)
							await sleep(1000);
							authState = await cM.getAuthStateForCredential(credentials?.apiId as number, credentials?.phoneNumber as string)
							if (authState == TelepilotAuthState.WAIT_PASSWORD) {
								returnData.push("MFA Password:");
							} else if (authState == TelepilotAuthState.WAIT_READY) {
								returnData.push("You have succesfully logged in. You can close this chat and start using Telepilot.");
							} else {
								returnData.push("Unexpected authState: " + authState);
							}
							break;
						case TelepilotAuthState.WAIT_PASSWORD:
							const password = message;
							await cM.clientLoginSendAuthenticationPassword(
								credentials?.apiId as number,
								password,
								credentials?.phoneNumber as string
							)
							await sleep(1000);
							returnData.push("authState:" + await cM.getAuthStateForCredential(credentials?.apiId as number, credentials?.phoneNumber as string));
							break;
						case TelepilotAuthState.WAIT_READY:
							returnData.push("You are logged in with phoneNumber " + credentials?.phoneNumber);
							break;
						default:
							debug("unexpected authState=" + authState)
							returnData.push("unexpected authState=" + authState);
							break;
					}
				}
			} else if (operation === 'closeSession') {
				try {
					cM.closeLocalSession(credentials?.apiId as number, credentials?.phoneNumber as string)
				} catch (e) {
					throw e;
				}
				returnData.push("Telegram Account " + credentials?.phoneNumber + " disconnected.");
			} else if (operation === 'removeTdDatabase') {
				await cM.deleteLocalInstance(credentials?.apiId as number, credentials?.phoneNumber as string);
				returnData.push({
					text: "Telegram Account disconnected, local session has been cleared.\nPlease login again. Please check our guide at https://telepilot.co/login-howto\n" +
						"Or use /help"
				});
			}
		} else {
			const clientSession = await cM.createClientSetAuthHandlerForPhoneNumberLogin(
				credentials?.apiId as number,
				credentials?.apiHash as string,
				credentials?.phoneNumber as string,
			);
			debug("clientSession.authState=" + clientSession.authState)
			if (clientSession.authState != TelepilotAuthState.WAIT_READY) {
				returnData.push({
					text: "Telegram account not logged in.\n" +
						"Please use ChatTrigger node together with loginWithPhoneNumber action.\n" +
						"Please check our guide at https://telepilot.co/login-howto or use /help"
				});
				await cM.closeLocalSession(credentials?.apiId as number, credentials?.phoneNumber as string)
				throw new NodeOperationError(this.getNode(), "Please login: https://telepilot.co/login-howto")
			} else {
				client = clientSession.client as TelegramClient;
			}
		}

		// For each item, make an API call to create a contact
		try {
			if (resource === 'user') {
				if (!client) {
					throw new NodeOperationError(this.getNode(), "Client not initialized. Please login first.");
				}
				if (operation === 'getMe') {
					const result = await client!.getMe();
					returnData.push(serializeGramJSObject(result));
				} else if (operation === 'getUser') {
					const user_id = this.getNodeParameter('user_id', 0) as string;
					const entity = await client!.getEntity(parseInt(user_id));
					returnData.push(serializeGramJSObject(entity));
				} else if (operation === 'getUserFullInfo') {
					const user_id = this.getNodeParameter('user_id', 0) as string;
					const entity = await client!.getEntity(parseInt(user_id));
					if (entity instanceof Api.User) {
						const fullInfo = await client!.invoke(new Api.users.GetFullUser({ id: entity }));
						returnData.push(serializeGramJSObject(fullInfo));
					} else {
						throw new NodeOperationError(this.getNode(), "Entity is not a user");
					}
				} else if (operation === 'createPrivateChat') {
					const user_id = this.getNodeParameter('user_id', 0) as string;
					const entity = await client!.getEntity(parseInt(user_id));
					if (entity instanceof Api.User) {
						const dialog = await client!.getDialogs();
						const chat = dialog.find((d: any) => d.entity.id.equals(entity.id));
						if (chat) {
							returnData.push(serializeGramJSObject(chat));
						} else {
							// Create new dialog by sending a message or just return entity
							returnData.push(serializeGramJSObject(entity));
						}
					} else {
						throw new NodeOperationError(this.getNode(), "Entity is not a user");
					}
				} else if (operation === 'createNewSecretChat') {
					const user_id = this.getNodeParameter('user_id', 0) as string;
					const entity = await client!.getEntity(parseInt(user_id));
					if (entity instanceof Api.User) {
						const result = await client!.invoke(new Api.messages.RequestEncryption({ userId: entity, randomId: Math.floor(Math.random() * 0xFFFFFFFF) }));
						returnData.push(serializeGramJSObject(result));
					} else {
						throw new NodeOperationError(this.getNode(), "Entity is not a user");
					}
				}
			} else if (resource === 'contact') {
				if (!client) {
					throw new NodeOperationError(this.getNode(), "Client not initialized. Please login first.");
				}
				if (operation === 'getContacts') {
					const contacts = await client!.invoke(new Api.contacts.GetContacts({ hash: BigInt(0) as any }));
					returnData.push(serializeGramJSObject(contacts));
				}
			} else if (resource === 'chat') {
				if (!client) {
					throw new NodeOperationError(this.getNode(), "Client not initialized. Please login first.");
				}
				if (operation === 'getChatHistory') {
					const chat_id = this.getNodeParameter('chat_id', 0) as string;
					const from_message_id = this.getNodeParameter('from_message_id', 0) as string;
					const entity = await client!.getEntity(parseInt(chat_id));
					const messages = await client!.getMessages(entity, {
						limit: 1,
						minId: parseInt(from_message_id) || undefined,
					});
					returnData.push(messages.map((m: any) => serializeGramJSObject(m)));
				} else if (operation === 'getChats') {
					const dialogs = await client!.getDialogs({ limit: 9999 });
					returnData.push(dialogs.map((d: any) => serializeGramJSObject(d)));
				} else if (operation === 'getChat') {
					const chat_id = this.getNodeParameter('chat_id', 0) as string;
					const entity = await client!.getEntity(parseInt(chat_id));
					returnData.push(serializeGramJSObject(entity));
				} else if (operation === 'searchPublicChat') {
					const username = this.getNodeParameter('username', 0) as string;
					const entity = await client!.getEntity(username);
					debug(username);
					debug(entity);
					returnData.push(serializeGramJSObject(entity));
				} else if (operation === 'searchPublicChats') {
					const query = this.getNodeParameter('query', 0) as string;
					const result = await client!.invoke(new Api.contacts.Search({ q: query, limit: 100 }));
					debug(query);
					debug(result);
					returnData.push(serializeGramJSObject(result));
				} else if (operation === 'joinChat') {
					const chat_id = this.getNodeParameter('chat_id', 0) as string;
					const entity = await client!.getEntity(parseInt(chat_id));
					if (entity instanceof Api.Channel) {
						const result = await client!.invoke(new Api.channels.JoinChannel({ channel: entity }));
					debug(chat_id);
					debug(result);
						returnData.push(serializeGramJSObject(result));
					} else {
						throw new NodeOperationError(this.getNode(), "Entity is not a channel");
					}
				} else if (operation === 'openChat') {
					const chat_id = this.getNodeParameter('chat_id', 0) as string;
					// In GramJS, opening a chat is not a separate operation
					const entity = await client!.getEntity(parseInt(chat_id));
					debug(chat_id);
					returnData.push({ success: true, entity: serializeGramJSObject(entity) });
				} else if (operation === 'closeChat') {
					const chat_id = this.getNodeParameter('chat_id', 0) as string;
					// In GramJS, closing a chat is not a separate operation
					debug(chat_id);
					returnData.push({ success: true });
				} else if (operation === 'toggleChatIsMarkedAsUnread') {
					const chat_id = this.getNodeParameter('chat_id', 0) as string;
					const is_marked_as_unread = this.getNodeParameter('is_marked_as_unread', 0) as boolean;
					const entity = await client!.getEntity(parseInt(chat_id));
					// Convert entity to InputPeer
					let inputPeer: Api.TypeInputPeer;
					if (entity instanceof Api.User) {
						const accessHash = (entity.accessHash !== undefined && entity.accessHash !== null) ? (typeof entity.accessHash === 'bigint' ? entity.accessHash : BigInt(String(entity.accessHash))) : BigInt(0);
						inputPeer = new Api.InputPeerUser({ userId: entity.id, accessHash: accessHash as any });
					} else if (entity instanceof Api.Chat) {
						inputPeer = new Api.InputPeerChat({ chatId: entity.id });
					} else if (entity instanceof Api.Channel) {
						const accessHash = (entity.accessHash !== undefined && entity.accessHash !== null) ? (typeof entity.accessHash === 'bigint' ? entity.accessHash : BigInt(String(entity.accessHash))) : BigInt(0);
						inputPeer = new Api.InputPeerChannel({ channelId: entity.id, accessHash: accessHash as any });
					} else {
						throw new NodeOperationError(this.getNode(), "Unsupported entity type for MarkDialogUnread");
					}
					const dialogPeer = new Api.InputDialogPeer({ peer: inputPeer });
					const result = await client!.invoke(new Api.messages.MarkDialogUnread({ peer: dialogPeer, unread: is_marked_as_unread }));
					returnData.push(serializeGramJSObject(result));
				} else if (operation === 'createNewSupergroupChat') {
					const title = this.getNodeParameter('title', 0) as string;
					const is_channel = this.getNodeParameter('is_channel', 0) as boolean;
					const description = this.getNodeParameter('description', 0) as string;
					const result = await client!.invoke(new Api.channels.CreateChannel({
						title,
						about: description,
						broadcast: is_channel,
						megagroup: !is_channel,
					}));
					returnData.push(serializeGramJSObject(result));
				} else if (operation === 'deleteChat') {
					const chat_id = this.getNodeParameter('chat_id', 0) as string;
					const entity = await client!.getEntity(parseInt(chat_id));
					// In GramJS, deleteDialog is a method on client
					await (client! as any).deleteDialog(entity, { revoke: false });
					returnData.push({ success: true });
				} else if (operation === 'addChatMembers') {
					const chat_id = this.getNodeParameter('chat_id', 0) as string;
					const user_ids = this.getNodeParameter('user_ids', 0) as string;

					const idsArray = user_ids
						.toString()
						.split(',')
						.map((s) => parseInt(s.trim()));
					
					const entityResult = await client!.getEntity(parseInt(chat_id));
					if (!entityResult) {
						throw new NodeOperationError(this.getNode(), "Failed to get entity");
					}
					const entity = entityResult;
					const usersResults = await Promise.all(idsArray.map(async (id: number) => {
						// Use non-null assertion - we'll handle errors if entity is not found
						const entity = await client!.getEntity(id);
						if (!entity) {
							throw new NodeOperationError(this.getNode(), `Entity not found for id ${id}`);
						}
						return entity;
					}));
					// TypeScript assertion: we've checked all entities above
					const users = usersResults;
					
					if (entity instanceof Api.Channel) {
						if (!users || users.length === 0) {
							throw new NodeOperationError(this.getNode(), "Failed to get user entities or no users provided");
						}
						const userEntities = users.filter((u: any): u is Api.User => u instanceof Api.User);
						if (!userEntities || userEntities.length === 0) {
							throw new NodeOperationError(this.getNode(), "No valid users found to add");
						}
						const result = await client!.invoke(new Api.channels.InviteToChannel({
							channel: entity,
							users: userEntities as any,
						}));
						returnData.push(serializeGramJSObject(result));
					} else {
						throw new NodeOperationError(this.getNode(), "Entity is not a channel");
					}
				} else if (operation === 'sendChatAction') {
					const chat_id = this.getNodeParameter('chat_id', 0) as string;
					const actionType = this.getNodeParameter('action', 0) as string;
					const entity = await client!.getEntity(parseInt(chat_id));
					
					let action: Api.TypeSendMessageAction;
					switch (actionType) {
						case 'chatActionTyping':
							action = new Api.SendMessageTypingAction();
							break;
						case 'chatActionRecordingVoiceNote':
							action = new Api.SendMessageRecordAudioAction();
							break;
						case 'chatActionUploadingPhoto':
							action = new Api.SendMessageUploadPhotoAction({ progress: 0 });
							break;
						case 'chatActionUploadingVideo':
							action = new Api.SendMessageUploadVideoAction({ progress: 0 });
							break;
						case 'chatActionUploadingDocument':
							action = new Api.SendMessageUploadDocumentAction({ progress: 0 });
							break;
						case 'chatActionUploadingVoiceNote':
							action = new Api.SendMessageUploadAudioAction({ progress: 0 });
							break;
						case 'chatActionCancel':
							action = new Api.SendMessageCancelAction();
							break;
						default:
							action = new Api.SendMessageTypingAction();
					}

					const result = await client!.invoke(new Api.messages.SetTyping({ peer: entity, action }));
					returnData.push(serializeGramJSObject(result));
				} else if (operation === 'sendMessageAudio') {
					// Creating a specific output object that will always be returned
					const outputItem: IDataObject = {
						operation: 'sendMessageAudio',
						success: false,
						error: null,
						result: null,
					};

					try {
						// Extract parameters
						const chat_id = this.getNodeParameter('chat_id', 0) as string;
						outputItem.chat_id = chat_id;

						// Get audio path based on source
						const audioSource = this.getNodeParameter('audioSource', 0) as string;
						outputItem.audioSource = audioSource;

						// Check if sending as voice message
						const sendAsVoice = this.getNodeParameter('sendAsVoice', 0, false) as boolean;
						outputItem.sendAsVoice = sendAsVoice;

						let audioFilePath = '';
						let processError = false;

						// Handle binary data source
						if (audioSource === 'binaryData') {
							try {
								const binaryPropertyName = this.getNodeParameter('audioBinaryPropertyName', 0) as string;
								outputItem.binaryPropertyName = binaryPropertyName;

								// Get binary data with better error messages
								const inputData = this.getInputData();
								if (!inputData || !inputData[0]) {
									outputItem.error = 'No input data available';
									processError = true;
								} else {
									const binaryData = inputData[0].binary;
									if (!binaryData) {
										outputItem.error = 'No binary data exists on input item';
										processError = true;
									} else {
										const binaryProperty = binaryData[binaryPropertyName];
										if (!binaryProperty) {
											outputItem.error = `Binary property "${binaryPropertyName}" not found`;
											processError = true;
										} else if (!binaryProperty.filepath) {
											outputItem.error = `Binary property "${binaryPropertyName}" does not contain a filepath`;
											processError = true;
										} else {
											audioFilePath = binaryProperty.filepath as string;
											outputItem.audioFilePath = audioFilePath;
										}
									}
								}
							} catch (binaryError) {
								outputItem.error = `Binary data error: ${binaryError.message}`;
								processError = true;
							}
						} else if (audioSource === 'filePath') {
							try {
								audioFilePath = this.getNodeParameter('audioFilePath', 0) as string;
								if (!audioFilePath) {
									outputItem.error = 'File path is empty';
									processError = true;
								} else {
									outputItem.audioFilePath = audioFilePath;
								}
							} catch (pathError) {
								outputItem.error = `File path error: ${pathError.message}`;
								processError = true;
							}
						} else {
							outputItem.error = `Invalid audio source: ${audioSource}`;
							processError = true;
						}

						// Parse additional parameters if no errors so far
						if (!processError) {
							let audioCaption = null;
							try {
								const captionValue = this.getNodeParameter('audioCaption', 0, '') as string;
								audioCaption = captionValue && captionValue.length > 0 ? captionValue : null;
								outputItem.audioCaption = audioCaption;
							} catch (error) {
								// Caption is optional, ignore errors
							}

							let reply_to_msg_id = '';
							try {
								reply_to_msg_id = this.getNodeParameter('reply_to_msg_id', 0, '') as string;
								outputItem.reply_to_msg_id = reply_to_msg_id;
							} catch (error) {
								// Reply ID is optional, ignore errors
							}

							// Check file existence
							try {
								const fs = require('fs');
								if (!fs.existsSync(audioFilePath)) {
									outputItem.error = `Audio file not found at path: ${audioFilePath}`;
									processError = true;
								} else {
									// Get file size and stats for debugging
									const stats = fs.statSync(audioFilePath);
									outputItem.fileSize = stats.size;
									outputItem.fileExists = true;

									// Check file format for voice messages
									if (sendAsVoice) {
										const fileExtension = audioFilePath.split('.').pop()?.toLowerCase();
										outputItem.fileExtension = fileExtension;

										// Telegram voice messages typically work best with .ogg format
										if (fileExtension !== 'ogg') {
											outputItem.warning = 'Voice messages work best with .ogg format. Your file is in .' + fileExtension + ' format. Consider converting to .ogg for better compatibility.';
											debug('Warning: Voice message format may not be optimal:', fileExtension);
										}

										// Check file size (Telegram has limits)
										const maxSize = 20 * 1024 * 1024; // 20MB limit
										if (stats.size > maxSize) {
											outputItem.error = `File size (${Math.round(stats.size / 1024 / 1024)}MB) exceeds Telegram's limit of 20MB for voice messages`;
											processError = true;
										}
									}
								}
							} catch (fsError) {
								outputItem.error = `File system error: ${fsError.message}`;
								processError = true;
							}
						}

						// Send the message if no errors occurred
						if (!processError) {
							try {
								const entity = await client!.getEntity(parseInt(chat_id));
								
								// In GramJS, voice messages are sent differently
								let result;
								if (sendAsVoice) {
									result = await client!.sendFile(entity, {
										file: audioFilePath,
										voiceNote: true,
										caption: (outputItem.audioCaption && typeof outputItem.audioCaption === 'string') ? outputItem.audioCaption : undefined,
										replyTo: (outputItem.reply_to_msg_id && typeof outputItem.reply_to_msg_id === 'string') ? parseInt(outputItem.reply_to_msg_id) : undefined,
									});
								} else {
									result = await client!.sendFile(entity, {
										file: audioFilePath,
										caption: (outputItem.audioCaption && typeof outputItem.audioCaption === 'string') ? outputItem.audioCaption : undefined,
										replyTo: (outputItem.reply_to_msg_id && typeof outputItem.reply_to_msg_id === 'string') ? parseInt(outputItem.reply_to_msg_id) : undefined,
									});
								}

								// Update output with success
								outputItem.success = true;
								outputItem.result = serializeGramJSObject(result);
							} catch (apiError: any) {
								// Enhanced error handling with more details
								outputItem.errorDetails = {
									message: apiError.message,
									code: apiError.code,
									stack: apiError.stack,
									chat_id: chat_id,
									sendAsVoice: sendAsVoice,
									filePath: audioFilePath,
									fileSize: outputItem.fileSize
								};

								// Log detailed error information
								debug('Telegram API error details:', JSON.stringify(outputItem.errorDetails, null, 2));

								if (apiError.message && apiError.message.includes('User restricted receiving of video messages')) {
									outputItem.error = 'The recipient has restricted receiving of voice messages. Please try sending as a regular audio file instead.';
									outputItem.errorType = 'USER_RESTRICTION';
								} else if (apiError.message && apiError.message.includes('FILE_REFERENCE_EXPIRED')) {
									outputItem.error = 'File reference has expired. Please try again.';
									outputItem.errorType = 'FILE_REFERENCE_EXPIRED';
								} else if (apiError.message && apiError.message.includes('FILE_ID_INVALID')) {
									outputItem.error = 'Invalid file ID. Please check the file and try again.';
									outputItem.errorType = 'FILE_ID_INVALID';
								} else if (apiError.message && apiError.message.includes('CHAT_WRITE_FORBIDDEN')) {
									outputItem.error = 'Cannot send messages to this chat. You may not have permission.';
									outputItem.errorType = 'CHAT_WRITE_FORBIDDEN';
								} else {
									outputItem.error = `Telegram API error: ${apiError.message || apiError}`;
									outputItem.errorType = 'UNKNOWN_ERROR';
								}
							}
						}
					} catch (generalError: any) {
						// Catch any other unexpected errors
						outputItem.error = `General error: ${generalError.message}`;
					}

					// Always add the output item to returnData
					returnData.push(outputItem);
				} else if (operation === 'sendMessageFile') {
					const chat_id = this.getNodeParameter('chat_id', 0) as string;
					const filePath = this.getNodeParameter('filePath', 0) as string;
					let fileCaption: string | null = this.getNodeParameter('fileCaption', 0) as string;
					const reply_to_msg_id = this.getNodeParameter('reply_to_msg_id', 0) as string;

					if (fileCaption === '' && fileCaption.length == 0) {
						fileCaption = null;
					}
					const entity = await client!.getEntity(parseInt(chat_id));
					const result = await client!.sendFile(entity, {
						file: filePath,
						caption: fileCaption || undefined,
						replyTo: reply_to_msg_id ? parseInt(reply_to_msg_id) : undefined,
					});
					returnData.push(serializeGramJSObject(result));
				} else if (operation === 'sendMessagePhoto') {
					const chat_id = this.getNodeParameter('chat_id', 0) as string;
					const localFilePath = this.getNodeParameter('localFilePath', 0) as string;
					let photoCaption: string | null = this.getNodeParameter('photoCaption', 0) as string;
					const reply_to_msg_id = this.getNodeParameter('reply_to_msg_id', 0) as string;

					if (photoCaption === '' && photoCaption.length == 0) {
						photoCaption = null;
					}
					const entity = await client!.getEntity(parseInt(chat_id));
					const result = await client!.sendFile(entity, {
						file: localFilePath,
						caption: photoCaption || undefined,
						replyTo: reply_to_msg_id ? parseInt(reply_to_msg_id) : undefined,
					});
					returnData.push(serializeGramJSObject(result));
				} else if (operation === 'editMessageText') {
					const chat_id = this.getNodeParameter('chat_id', 0) as string;
					const message_id = this.getNodeParameter('message_id', 0) as string;
					const messageText = this.getNodeParameter('messageText', 0) as string;
					const entity = await client!.getEntity(parseInt(chat_id));
					const result = await client!.editMessage(entity, {
						message: parseInt(message_id),
								text: messageText,
					});
					returnData.push(serializeGramJSObject(result));
				} else if (operation === 'deleteMessages') {
					const chat_id = this.getNodeParameter('chat_id', 0) as string;
					const message_ids = this.getNodeParameter('message_ids', 0) as string;
					const revoke = this.getNodeParameter('revoke', 0) as boolean;

					const idsArray = message_ids
						.toString()
						.split(',')
						.map((s) => parseInt(s.trim()));
					const entity = await client!.getEntity(parseInt(chat_id));
					const result = await client!.deleteMessages(entity, idsArray, {
						revoke,
					});
					returnData.push(serializeGramJSObject(result));
				} else if (operation === 'forwardMessages') {
					const chat_id = this.getNodeParameter('chat_id', 0) as string;
					const from_chat_id = this.getNodeParameter('from_chat_id', 0) as string;

					const message_ids: string = this.getNodeParameter('message_ids', 0) as string;
					debug(message_ids);
					const idsArray = message_ids
						.toString()
						.split(',')
						.map((s) => parseInt(s.trim()))
						.filter((s) => !isNaN(s));
					debug(idsArray);

					const toEntity = await client!.getEntity(parseInt(chat_id));
					const fromEntity = await client!.getEntity(parseInt(from_chat_id));
					const result = await client!.forwardMessages(toEntity, {
						messages: idsArray,
						fromPeer: fromEntity,
					});
					returnData.push(serializeGramJSObject(result));
				}
			} else if (resource === 'file') {
				if (!client) {
					throw new NodeOperationError(this.getNode(), "Client not initialized. Please login first.");
				}
				if (operation === 'getRemoteFile') {
					const remote_file_id = this.getNodeParameter('remote_file_id', 0) as string;
					// In GramJS, we need to get the file from a message or use downloadMedia
					// This is a simplified version - may need message context
					const result = { file_id: remote_file_id, note: "Use downloadFile with message context" };
					returnData.push(result);
				} else if (operation === 'downloadFile') {
					const file_id = this.getNodeParameter('file_id', 0) as string;
					// In GramJS, file download requires message context
					// This is a placeholder - actual implementation would need message entity
					const result = { file_id, note: "File download requires message context in GramJS" };
					returnData.push(result);
				}
			} else if (resource === 'message') {
				if (!client) {
					throw new NodeOperationError(this.getNode(), "Client not initialized. Please login first.");
				}
				if (operation === 'getMessage') {
					const chat_id = this.getNodeParameter('chat_id', 0) as string;
					const message_id = this.getNodeParameter('message_id', 0) as string;
					const entity = await client!.getEntity(parseInt(chat_id));
					const messages = await client!.getMessages(entity, { ids: [parseInt(message_id)] });
					if (messages.length > 0) {
						returnData.push(serializeGramJSObject(messages[0]));
					} else {
						throw new NodeOperationError(this.getNode(), "Message not found");
					}
				} else if (operation === 'sendMessage') {
					const chat_id = this.getNodeParameter('chat_id', 0) as string;
					const messageText = this.getNodeParameter('messageText', 0) as string;
					const reply_to_msg_id = this.getNodeParameter('reply_to_msg_id', 0) as string;
					const entity = await client!.getEntity(parseInt(chat_id));
					const result = await client!.sendMessage(entity, {
						message: messageText,
						replyTo: reply_to_msg_id ? parseInt(reply_to_msg_id) : undefined,
					});
					returnData.push(serializeGramJSObject(result));
				}
			} else if (resource === 'group') {
				if (!client) {
					throw new NodeOperationError(this.getNode(), "Client not initialized. Please login first.");
				}
				if (operation === 'getSupergroup') {
					const supergroup_id = this.getNodeParameter('supergroup_id', 0);
					if (!supergroup_id) {
						throw new NodeOperationError(this.getNode(), "supergroup_id is required");
					}
					const entity = await client!.getEntity(parseInt(supergroup_id.toString()));
					if (entity instanceof Api.Channel) {
						returnData.push(serializeGramJSObject(entity));
					} else {
						throw new NodeOperationError(this.getNode(), "Entity is not a supergroup/channel");
					}
				} else if (operation === 'getSupergroupFullInfo') {
					const supergroup_id = this.getNodeParameter('supergroup_id', 0);
					if (!supergroup_id) {
						throw new NodeOperationError(this.getNode(), "supergroup_id is required");
					}
					const entity = await client!.getEntity(parseInt(supergroup_id.toString()));
					if (entity instanceof Api.Channel) {
						const result = await client!.invoke(new Api.channels.GetFullChannel({ channel: entity }));
						returnData.push(serializeGramJSObject(result));
					} else {
						throw new NodeOperationError(this.getNode(), "Entity is not a supergroup/channel");
					}
				}
			}
		} catch (e: any) {
			if (e.message && (e.message.includes("closed") || e.message.includes("disconnected"))) {
				cM.markClientAsClosed(credentials?.apiId as number, credentials?.phoneNumber as string);
				throw new NodeOperationError(this.getNode(), "Session was closed or terminated. Please login again: https://telepilot.co/login-howto")
			} else if (e.message && e.message.includes("Unauthorized")) {
				cM.markClientAsClosed(credentials?.apiId as number, credentials?.phoneNumber as string);
				throw new NodeOperationError(this.getNode(), "Please login: https://telepilot.co/login-howto")
			} else {
				throw(e as NodeOperationError);
			}
		}
		// debug('finished execution, length=' + JSON.stringify(result).length)
		// Map data to n8n data structure
		return [this.helpers.returnJsonArray(returnData)];
	}
}
