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
	$(CLASP) create --type sheets --title "Agent rights" --rootDir src
	mv appsscript.json.keep src/appsscript.json
	if [ -f src/.clasp.json ]; then mv src/.clasp.json .; fi # clasp 2.4.2 puts it in rootDir

push:
	$(CLASP) push

# The first deploy makes the URL that webkeys carry; after that, pass its
# id so the URL (and every webkey) stays: make deploy DEPLOYMENT_ID=AKf...
deploy: push
	$(CLASP) deploy $(if $(DEPLOYMENT_ID),--deploymentId $(DEPLOYMENT_ID)) --description "$(shell git describe --always --dirty)"

# give an agent an invitation to be a guest: paste it, unseen; it waits
# in the agent's inbox (the keyring's com.madmode.gcaps.Message items) until adopted
give:
	node scripts/give.js

# the keyring's gcaps names, and what each is for; never the secrets
keys:
	node scripts/keys.js

.PHONY: test typecheck create push deploy give keys
