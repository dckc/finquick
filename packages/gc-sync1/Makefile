SQLITE3 = sqlite3
# determined with
# gnucash --debug --extra
# per https://wiki.gnucash.org/wiki/Python_shell
PYINIT=/usr/share/gnucash/python/init.py
#
# tested with
# https://packages.ubuntu.com/jammy/gnucash 1:4.8-1build2
SITE_GUILE=/usr/share/guile/site/3.0/
GUILE=guile
SO_LIBS=/usr/lib/x86_64-linux-gnu/gnucash:/usr/lib/x86_64-linux-gnu/gnucash/gnucash:/usr/lib/x86_64-linux-gnu

CONFIG=$(HOME)/.config/gnucash/config-user.scm
# (gnc-build-userdata-path "...")
USERDATA=$(HOME)/.local/share/gnucash/


simple-checkbook.sql: simple-checkbook.gnucash
	$(SQLITE3) $< .dump >$@ || (rm $@; exit 1)

# dead end. no way to add menu item to run python code
pyshell-enable:
	echo change if False: to if True:
	EDITOR=gedit sudoedit $(PYINIT)

repl:
	LD_LIBRARY_PATH=$(SO_LIBS) $(GUILE) -L $(SITE_GUILE)

SITE_GUILE=/usr/share/guile/site/3.0/
GUILE=guile
SO_LIBS=/usr/lib/x86_64-linux-gnu/gnucash:/usr/lib/x86_64-linux-gnu/gnucash/gnucash:/usr/lib/x86_64-linux-gnu
check: sync-uncat-lib.scm
	LD_LIBRARY_PATH=$(SO_LIBS) $(GUILE) -L $(SITE_GUILE) $<

# Debugging
# gnucash --debug --log gnc.scm=debug
# per https://wiki.gnucash.org/wiki/Custom_Reports#Debugging_your_report


# the pure parts of the Reports > Finquick items; any guile 3 will do
test: clean-desc-lib.scm clean-desc-test.scm amazon-match-lib.scm amazon-match-test.scm propose-lib.scm propose-test.scm
	$(GUILE) --no-auto-compile clean-desc-test.scm
	$(GUILE) --no-auto-compile amazon-match-test.scm
	$(GUILE) --no-auto-compile propose-test.scm

# symlink the menu handlers where config-user.scm loads them from
install:
	for f in finquick-menu.scm sync-uncat.scm sync-uncat-lib.scm clean-desc.scm clean-desc-lib.scm amazon-match.scm amazon-match-lib.scm propose.scm propose-lib.scm; do \
	  ln -sf $(CURDIR)/$$f $(USERDATA)$$f; done
