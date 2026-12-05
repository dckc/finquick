# gcaps: webkeys for narrow views of Google data; see README.md
CLASP ?= npx -y @google/clasp@2.4.2

test:
	node --test

# src/ is Apps Script (one global scope); types/ declares what it uses
# that @types/google-apps-script lacks. From a worktree without
# node_modules: make typecheck NODE_MODULES=~/projects/finquick/node_modules
NODE_MODULES ?= ../../node_modules
typecheck:
	$(NODE_MODULES)/.bin/tsc -p jsconfig.json --typeRoots $(NODE_MODULES)/@types

# once: a new spreadsheet with this script bound to it; writes .clasp.json
create:
	cp src/appsscript.json appsscript.json.keep # create writes a default one
	$(CLASP) create --type sheets --title "Agent webkeys" --rootDir src
	mv appsscript.json.keep src/appsscript.json
	if [ -f src/.clasp.json ]; then mv src/.clasp.json .; fi # clasp 2.4.2 puts it in rootDir

push:
	$(CLASP) push

# The first deploy makes the URL that webkeys carry; after that, pass its
# id so the URL (and every webkey) stays: make deploy DEPLOYMENT_ID=AKf...
deploy: push
	$(CLASP) deploy $(if $(DEPLOYMENT_ID),--deploymentId $(DEPLOYMENT_ID)) --description "$(shell git describe --always --dirty)"

# make cache WEBKEY=~/.config/gcaps/hail-roof.webkey OUT=~/dmfin/.tmp/cache-gmail/hail-roof
# and, to narrow the webkey's query: REFINE=after:2001/01/01
cache:
	node scripts/mail-cache.js $(WEBKEY) $(OUT) $(if $(REFINE),'$(REFINE)')

# make key KEY=~/dmfin/.tmp/keys/fin-agent.webkey: paste a webkey, unseen;
# it's saved 0600, and its row id's first 8 hex digits are printed
key:
	node scripts/save-webkey.js $(KEY)

# make accept NAME=projects-ro: paste an invitation, unseen; see what
# it's for; on a yes, its session's webkey goes into the keyring as NAME
accept:
	node scripts/accept.js $(NAME)

# give an agent an invitation: paste it, unseen; it waits in the
# agent's inbox (the keyring, service gcaps-inbox) until it's adopted
give:
	node scripts/give.js

# the keyring's gcaps names, and what each is for; never the secrets
keys:
	node scripts/keyring.js list

# make import NAME=fin-agent KEY=~/dmfin/.tmp/keys/fin-agent.webkey:
# a webkey file into the keyring; then delete the file
import:
	node scripts/keyring.js import $(NAME) $(KEY)

.PHONY: test typecheck create push deploy cache key accept give keys import
