import type { INodeProperties } from 'n8n-workflow';

export const whatsAppResources: INodeProperties = {
	displayName: 'Resource',
	name: 'resource',
	type: 'options',
	options: [
		{ name: 'Login', value: 'login' },
		{ name: 'Message', value: 'message' },
		{ name: 'Chat', value: 'chat' },
	],
	default: 'message',
	required: true,
};

export const whatsAppLoginOperations: INodeProperties = {
	displayName: 'Operation',
	name: 'operation',
	type: 'options',
	displayOptions: { show: { resource: ['login'] } },
	options: [
		{ name: 'Login with QR (ChatTrigger)', value: 'login' },
		{ name: 'Close Session', value: 'closeSession' },
		{ name: 'Delete Session', value: 'deleteSession' },
	],
	default: 'login',
	required: true,
};

export const whatsAppMessageOperations: INodeProperties = {
	displayName: 'Operation',
	name: 'operation',
	type: 'options',
	displayOptions: { show: { resource: ['message'] } },
	options: [
		{ name: 'Send Text Message', value: 'sendMessage' },
		{ name: 'Send Image', value: 'sendImage' },
		{ name: 'Send File', value: 'sendFile' },
	],
	default: 'sendMessage',
	required: true,
};

export const whatsAppChatOperations: INodeProperties = {
	displayName: 'Operation',
	name: 'operation',
	type: 'options',
	displayOptions: { show: { resource: ['chat'] } },
	options: [
		{ name: 'Get Chats', value: 'getChats' },
	],
	default: 'getChats',
	required: true,
};

export const variableChatId: INodeProperties = {
	displayName: 'Chat ID (JID)',
	name: 'chatId',
	type: 'string',
	required: true,
	displayOptions: {
		show: {
			resource: ['message'],
			operation: ['sendMessage', 'sendImage', 'sendFile'],
		},
	},
	default: '',
	placeholder: '1234567890@s.whatsapp.net or group-id@g.us',
	description: 'WhatsApp chat ID. Use number@s.whatsapp.net for users, id@g.us for groups',
};

export const variableMessageText: INodeProperties = {
	displayName: 'Message Text',
	name: 'messageText',
	type: 'string',
	required: true,
	displayOptions: {
		show: { resource: ['message'], operation: ['sendMessage'] },
	},
	default: '',
	placeholder: 'Hello!',
};

export const variableImagePath: INodeProperties = {
	displayName: 'Image Path',
	name: 'imagePath',
	type: 'string',
	required: true,
	displayOptions: {
		show: { resource: ['message'], operation: ['sendImage'] },
	},
	default: '',
	placeholder: '/path/to/image.jpg',
};

export const variableFilePath: INodeProperties = {
	displayName: 'File Path',
	name: 'filePath',
	type: 'string',
	required: true,
	displayOptions: {
		show: { resource: ['message'], operation: ['sendFile'] },
	},
	default: '',
	placeholder: '/path/to/file.pdf',
};

export const variableCaption: INodeProperties = {
	displayName: 'Caption',
	name: 'caption',
	type: 'string',
	displayOptions: {
		show: { resource: ['message'], operation: ['sendImage', 'sendFile'] },
	},
	default: '',
};
