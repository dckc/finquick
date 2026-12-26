# A local Garage, for trying trover against a real S3 service.
# Garage comes from nixpkgs: nix shell nixpkgs#garage_2, or set GARAGE=/path/to/garage.

GARAGE ?= garage
G = .garage
PORT ?= 13900
BUCKET ?= trover-dev

## Show available targets
help:
	@awk 'BEGIN {d=""} /^## / {d=substr($$0,4)} \
	  /^[a-zA-Z0-9_.\/$$()-]+:/ {if(d) {split($$0,t,":"); \
	  printf "  %-18s  %s\n", t[1], d; d=""}}' \
	  $(MAKEFILE_LIST)

$(G)/garage.toml: scripts/garage-config.js
	mkdir -p -m 700 $(G)
	(umask 077; ./scripts/garage-config.js $(G) $(PORT) > $@)

## Run a one-node Garage in the foreground, on 127.0.0.1:$(PORT)
garage: $(G)/garage.toml
	$(GARAGE) -c $< server

## With Garage running: a bucket and key, as S3_* and AWS_* for the scripts (. .garage/env.sh)
$(G)/env.sh: $(G)/garage.toml
	(umask 077; GARAGE=$(GARAGE) ./scripts/garage-bucket.js $< $(BUCKET) > $@.tmp) && mv $@.tmp $@

## Unit tests, and the S3 test against Garage if .garage/env.sh exists
test:
	npm test
	if [ -f $(G)/env.sh ]; then . ./$(G)/env.sh && npm test; fi

.PHONY: help garage test
