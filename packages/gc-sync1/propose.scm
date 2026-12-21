;; propose.scm
;; Reports > Finquick > Apply Proposed Changes: read a proposal file
;; (see propose-lib.scm), show its changes with a checkbox each, and
;; apply the ones left checked. A change whose split no longer looks
;; as it expects is skipped. The outcome (applied, declined, skipped)
;; goes beside the proposal, as NAME.outcome.scm, for whoever wrote
;; it to read.
;;
;; The proposal is data, and only names splits: this handler holds
;; the book, and changes only what the person leaves checked.
;;
;; Load from ~/.config/gnucash/config-user.scm; see README.md.
;;
;; Copyright (C) 2026 by Dan Connolly
;; SPDX-License-Identifier: Apache-2.0

(load (gnc-build-userdata-path "finquick-menu.scm"))
(load (gnc-build-userdata-path "propose-lib.scm"))
(use-modules (propose-lib))
(use-modules ((srfi srfi-1) #:select (filter-map find partition)))
(use-modules ((ice-9 rdelim) #:select (read-line)))
(use-modules ((ice-9 popen) #:select (open-pipe* close-pipe))) ; OPEN_READ is core
(use-modules ((gnucash core-utils) #:select (N_)))
(use-modules ((gnucash utilities) #:select (gnc:msg)))
(use-modules (gnucash engine))
(use-modules (gnucash app-utils))   ; gnc-get-current-root-account
(use-modules (gnucash gnome-utils)) ; gnc-verify-dialog, gnc-info-dialog

(define (propose-dir-file) (gnc-build-userdata-path "finquick-propose-dir"))

(define (propose-start-dir)
  "the folder of the last proposal picked, if it's still there; else
$FINQUICK_PROPOSALS, else home"
  (let* ((saved (false-if-exception
                 (call-with-input-file (propose-dir-file) read-line)))
         (dir (if (and (string? saved) (file-exists? saved)) saved
                  (or (getenv "FINQUICK_PROPOSALS") (getenv "HOME")))))
    (if (string-suffix? "/" dir) dir (string-append dir "/"))))

(define (propose-remember-dir! path)
  (false-if-exception
   (call-with-output-file (propose-dir-file)
     (lambda (port) (display (dirname path) port) (newline port)))))

;; zenity 4 can't attach to GnuCash's window (--attach does nothing), and
;; the window manager's focus-stealing prevention opens it behind
;; GnuCash. So start it, wait for its window, and raise it with xdotool,
;; if there is one. zenity's output and exit code pass through.
(define propose-raise-script
  "zenity \"$@\" & z=$!
command -v xdotool >/dev/null &&
  timeout 5 xdotool search --sync --onlyvisible --pid \"$z\" windowactivate >/dev/null 2>&1
wait \"$z\"")

(define (propose-zenity . args)
  "zenity's first line of output and exit code; code 127 if there's no zenity"
  (catch 'system-error
    (lambda ()
      (let* ((port (apply open-pipe* OPEN_READ "sh" "-c" propose-raise-script "propose-zenity" args))
             (line (read-line port))
             (code (status:exit-val (close-pipe port))))
        (values (if (eof-object? line) "" line) code)))
    (lambda _ (values "" 127))))

;; GnuCash's Scheme has no file chooser (gnc_file_dialog isn't bound),
;; so we ask zenity: the person designates the one file to read.
(define (propose-choose-file)
  "the proposal the person picks, or #f"
  (call-with-values
      (lambda ()
        (propose-zenity "--file-selection" "--title=Proposed changes"
                        (string-append "--filename=" (propose-start-dir))
                        "--file-filter=Proposals | *.scm"
                        "--file-filter=All files | *"))
    (lambda (path code)
      (cond
       ((and (eqv? code 0) (not (string-null? path)))
        (propose-remember-dir! path)
        path)
       ((eqv? code 127)
        (gnc-error-dialog '() "Apply Proposed Changes needs zenity, to pick the file.")
        #f)
       (else #f)))))

(define (propose-null? x) (or (not x) (null? x)))

(define (propose-find-split root change)
  "the split CHANGE names, if it's in the account CHANGE expects, else #f"
  (let ((acct (gnc-account-lookup-by-code root (assq-ref (change-expect change) 'account))))
    (and (not (propose-null? acct))
         (find (lambda (s) (string=? (gncSplitGetGUID s) (change-guid change)))
               (xaccAccountGetSplitList acct)))))

(define (propose-observe split)
  (let ((txn (xaccSplitGetParent split)))
    `((account . ,(xaccAccountGetCode (xaccSplitGetAccount split)))
      (amount . ,(xaccSplitGetAmount split))
      (date . ,(gnc-print-time64 (xaccTransGetDate txn) "%Y-%m-%d"))
      (description . ,(xaccTransGetDescription txn))
      (memo . ,(xaccSplitGetMemo split)))))

(define (propose-lookup-path root path)
  "the account at PATH, names separated by \":\" whatever the book's
separator is (it's a preference), or #f"
  (let loop ((acct root) (names (string-split path #\:)))
    (cond
     ((null? names) acct)
     ((find (lambda (a) (string=? (xaccAccountGetName a) (car names)))
            (gnc-account-get-children acct))
      => (lambda (a) (loop a (cdr names))))
     (else #f))))

(define (propose-target root change)
  "the account CHANGE moves its split to: #f if it doesn't, 'missing if there's no such account"
  (let ((set (change-set change)))
    (cond
     ((assq-ref set 'account)
      => (lambda (code) (let ((a (gnc-account-lookup-by-code root code))) (if (propose-null? a) 'missing a))))
     ((assq-ref set 'account-name)
      => (lambda (name) (let ((a (propose-lookup-path root name))) (if (propose-null? a) 'missing a))))
     (else #f))))

(define (propose-check root change)
  "(split . observed) if CHANGE can be applied now; else why not, as a string"
  (let* ((split (propose-find-split root change))
         (observed (and split (propose-observe split)))
         (why-not (check-change change observed)))
    (cond
     (why-not why-not)
     ((eq? (propose-target root change) 'missing) "no such account to move it to")
     (else (cons split observed)))))

(define (propose-apply! root change split)
  (let ((txn (xaccSplitGetParent split))
        (set (change-set change))
        (target (propose-target root change)))
    (gnc:msg "propose: " (change-guid change) " " set)
    (xaccTransBeginEdit txn)
    (when target (xaccSplitSetAccount split target))
    (cond ((assq-ref set 'description) => (lambda (d) (xaccTransSetDescription txn d))))
    (cond ((assq-ref set 'memo) => (lambda (m) (xaccSplitSetMemo split m))))
    (xaccTransCommitEdit txn)))

;; the dialogs take a printf format
(define (printf-safe s) (string-join (string-split s #\%) "%%"))

(define (propose-markup-safe s)
  (string-join
   (map (lambda (c) (case c ((#\&) "&amp;") ((#\<) "&lt;") ((#\>) "&gt;") (else (string c))))
        (string->list s))
   ""))

(define (propose-pick ready skipped)
  "the indexes of READY ((change split . observed) ...) the person leaves
checked, or #f if they cancel"
  (let ((rows (apply append
                     (map (lambda (r i) (list "TRUE" (number->string i)
                                              (change-summary (car r) (cddr r))))
                          ready (iota (length ready))))))
    (call-with-values
        (lambda ()
          (apply propose-zenity
                 "--list" "--checklist" "--title=Apply Proposed Changes"
                 (propose-markup-safe
                  (format #f "--text=Uncheck any you don't want. ~a more can't be applied now; see the outcome file."
                          (length skipped)))
                 "--width=1100" "--height=500"
                 "--column=Apply" "--column=n" "--column=Change"
                 "--hide-column=2" "--print-column=2" "--separator= "
                 rows))
      (lambda (out code)
        (and (eqv? code 0)
             (filter-map string->number (string-split out #\space)))))))

(define (propose-outcome-path path)
  (string-append (if (string-suffix? ".scm" path)
                     (substring path 0 (- (string-length path) 4))
                     path)
                 ".outcome.scm"))

(define (run-apply-proposal window)
  (let ((path (propose-choose-file)))
    (when path
      (let* ((root (gnc-get-current-root-account))
             (changes (call-with-input-file path read-proposal))
             (checked (map (lambda (c) (cons c (propose-check root c))) changes)))
        (call-with-values
            (lambda () (partition (lambda (r) (pair? (cdr r))) checked))
          (lambda (ready not-ready)
            (let* ((skipped (map (lambda (r) (cons (car r) (cdr r))) not-ready))
                   (picks (if (null? ready) '() (propose-pick ready skipped))))
              (when picks
                (let* ((chosen (map (lambda (i) (list-ref ready i)) picks))
                       (declined (filter-map (lambda (r i) (and (not (memv i picks)) (car r)))
                                             ready (iota (length ready))))
                       ;; look again: the book may have changed while the list was up
                       (applied
                        (filter-map
                         (lambda (r)
                           (let ((now (propose-check root (car r))))
                             (if (pair? now)
                                 (begin (propose-apply! root (car r) (car now)) (car r))
                                 (begin (set! skipped (cons (cons (car r) now) skipped)) #f))))
                         chosen))
                       (outcome (propose-outcome-path path)))
                  (call-with-output-file outcome
                    (lambda (port) (write-outcome port path applied declined skipped)))
                  (gnc-info-dialog
                   '() (printf-safe
                        (format #f "Applied ~a, declined ~a, skipped ~a.\n\nOutcome: ~a"
                                (length applied) (length declined) (length skipped) outcome))))))))))))

(define (propose-failed key . args)
  (format (current-error-port) "propose failed: ~a ~s~%" key args)
  (gnc-error-dialog '() (printf-safe (format #f "Apply Proposed Changes failed: ~a ~s" key args))))

(gnc-add-scm-extension
 (gnc:make-menu-item
  (N_ "Apply Proposed Changes")
  "3b0f6a2e-6c1d-4f7e-9a58-2d4e8c1b7f03"
  (N_ "Read a proposal file, uncheck what you don't want, apply the rest")
  finquick-menu-path
  (lambda (window)
    (catch #t (lambda () (run-apply-proposal window)) propose-failed))))
