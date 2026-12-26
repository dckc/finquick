# A trial of the whole path: mail sealed into a bucket, the list sealed, every message read back.
# By default the mail is synthetic. For a month of a real archive, `make extract` first, then
# `make trial` with the INDEX and ROOT it names. Mail is confidential, so all of it stays under
# .work/, mode 0700.

W = .work
ENV ?= ../trover/.garage/env.sh
INDEX ?= $(W)/synth/index.tsv
ROOT ?= $(dir $(INDEX))
T = node_modules/trover/scripts

SQFS ?=
MONTH ?= 2006-11

## Show available targets
help:
	@awk 'BEGIN {d=""} /^## / {d=substr($$0,4)} \
	  /^[a-zA-Z0-9_.\/$$()-]+:/ {if(d) {split($$0,t,":"); \
	  printf "  %-24s  %s\n", t[1], d; d=""}}' \
	  $(MAKEFILE_LIST)

$(W):
	mkdir -p -m 700 $@

## Synthetic mail: an mbox, a copy of one message, and index.tsv
$(W)/synth/index.tsv: scripts/synth-mail.js | $(W)
	./scripts/synth-mail.js $(W)/synth

$(W)/convergence.secret: | $(W)
	(umask 077; head -c 32 /dev/urandom > $@)

## INDEX sealed into the bucket in ENV: a capability list
$(W)/list.tsv: $(INDEX) $(W)/convergence.secret
	. $(ENV) && $(T)/seal.js $(INDEX) $(ROOT) $(W)/convergence.secret $@

## The list sealed in turn: one capability, the 9P attach name
$(W)/list.cap: $(W)/list.tsv
	(umask 077; . $(ENV) && $(T)/seal-list.js $< $(W)/convergence.secret > $@)

## Check that every capability reads back the bytes it was sealed from
verify: $(W)/list.tsv
	. $(ENV) && $(T)/verify.js $(INDEX) $(ROOT) $<

## The whole trial: seal, seal the list, verify
trial: $(W)/list.cap verify

$(W)/files/index.tsv: | $(W)
	$(if $(SQFS),,$(error set SQFS to the archive's squashfs))
	unsquashfs -q -f -d $(W)/files $(SQFS) index.tsv

$(W)/$(MONTH).index.tsv: $(W)/files/index.tsv scripts/select-month.js
	./scripts/select-month.js $< $(MONTH) > $@

# The files those rows point to, read from the squashfs in userspace, without mounting it.
$(W)/$(MONTH).paths: $(W)/$(MONTH).index.tsv
	awk -F'\t' 'NR > 1 { print $$(NF-2) }' $< | sort -u > $@.tmp
	unsquashfs -q -f -d $(W)/files -ef $@.tmp $(SQFS)
	mv $@.tmp $@

## MONTH of a real archive, from SQFS; then: make trial INDEX=.work/MONTH.index.tsv ROOT=.work/files/
extract: $(W)/$(MONTH).paths

.PHONY: help verify trial extract
