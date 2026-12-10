CLASP = ../../node_modules/.bin/clasp
SRC = $(wildcard *.js polyfill/*.js)

help: ## list targets
	@grep -E "^[a-z-]+:.*##" $(MAKEFILE_LIST) | sed "s/:.*##/:/"

check: ## compile all files in one global scope, as Apps Script loads them
	node check-load.mjs $(SRC)

push: check ## clasp push, if the check passes
	$(CLASP) push

.PHONY: help check push
