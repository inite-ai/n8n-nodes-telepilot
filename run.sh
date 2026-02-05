rm -rf dist/
pnpm run build
npm link

cd ~/.n8n/
mkdir -p nodes && cd nodes
npm link @inite/n8n-nodes-connect

#npm config set registry http://0.0.0.0:4873/

DEBUG=tdl,telegram-cred,telegram-node,telegram-trigger,telegram-cm EXECUTIONS_PROCESS=main N8N_LOG_LEVEL=debug n8n start
