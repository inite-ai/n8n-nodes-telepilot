import {
	ICredentialTestRequest,
	ICredentialType,
	INodeProperties,
} from 'n8n-workflow';

export class WhatsAppConnect implements ICredentialType {
	name = 'whatsAppConnect';
	displayName = 'inite connect - WhatsApp';
	properties: INodeProperties[] = [
		{
			displayName: 'Session ID',
			name: 'sessionId',
			type: 'string',
			default: 'default',
			description: 'Unique identifier for this WhatsApp session. Use different IDs for multiple accounts.',
			required: true,
		},
	];

	test: ICredentialTestRequest = {
		request: {
			baseURL: 'https://inite.ai',
			url: '/',
			method: 'GET',
		},
	};
}
