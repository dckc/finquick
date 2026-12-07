;; propose-lib.scm
;; Proposed changes to splits, as data: someone (an agent, a rules
;; engine) writes a proposal file; the person who holds the book reads
;; a preview, unchecks what they don't want, and applies the rest.
;;
;; A proposal is a file of forms like this one, read with `read`, so
;; it's data: nothing in it is evaluated.
;;
;;   (split "4f9c...e1"                     ; the split to change, by GUID
;;     (expect (account "9001")             ; where it is now: required
;;             (amount "600.00")            ; the rest are optional
;;             (date "2026-11-17")
;;             (description "PAYPAL INST XFER DANIEL CONNOLLY"))
;;     (set (account "6510-g")              ; by code; or (account-name "A:B:C")
;;          (description "Grace Fellowship") ; of its transaction
;;          (memo "Grace Renewed"))
;;     (why "PayPal receipt 2X39..."))      ; optional, shown in the preview
;;
;; A change is applied only if the split still looks as it expects;
;; otherwise it's skipped, with the reason. The outcome (applied,
;; declined, skipped) is written as forms of the same kind.
;;
;; Pure: no GnuCash, so `make test` runs it with plain guile.
;; The menu item that applies proposals is in propose.scm.
;;
;; Copyright (C) 2026 by Dan Connolly
;; SPDX-License-Identifier: Apache-2.0

(define-module (propose-lib))
(use-modules ((srfi srfi-1) #:select (every filter-map find)))
(use-modules ((srfi srfi-9) #:select (define-record-type)))
(use-modules ((ice-9 pretty-print) #:select (pretty-print)))

(export parse-change read-proposal
        change? change-guid change-expect change-set change-why change-form
        decimal->exact check-change change-summary
        write-outcome)

(define-record-type change
  (make-change guid expect set why form)
  change?
  (guid change-guid)       ; string
  (expect change-expect)   ; alist: field -> value; amount exact
  (set change-set)         ; alist: field -> string
  (why change-why)         ; string or #f
  (form change-form))      ; as read, for the outcome file

(define expect-fields '(account amount date description memo))
(define set-fields '(account account-name description memo))

(define (decimal->exact s)
  "the exact number a decimal string like \"-600.05\" names, or #f"
  (and (string? s)
       (string-every (lambda (c) (or (char-numeric? c) (memv c '(#\- #\.)))) s)
       (string->number (string-append "#e" s))))

(define (fields form allowed what)
  "FORM's (name \"value\") entries as an alist; error on any other shape"
  (map (lambda (entry)
         (unless (and (pair? entry) (memq (car entry) allowed)
                      (pair? (cdr entry)) (string? (cadr entry)) (null? (cddr entry)))
           (error (format #f "~a: expected one of ~a with a string, got" what allowed) entry))
         (cons (car entry) (cadr entry)))
       form))

(define (section name parts)
  "the entries of the (NAME ...) part, or #f"
  (let ((p (find (lambda (x) (and (pair? x) (eq? (car x) name))) parts)))
    (and p (cdr p))))

(define (parse-change form)
  "a change from a (split GUID (expect ...) (set ...) [(why ...)]) form"
  (unless (and (pair? form) (eq? (car form) 'split)
               (pair? (cdr form)) (string? (cadr form)))
    (error "expected (split \"guid\" ...), got" form))
  (let* ((parts (cddr form))
         (unknown (filter-map (lambda (p) (and (not (and (pair? p) (memq (car p) '(expect set why)))) p))
                              parts))
         (expect (fields (or (section 'expect parts) '()) expect-fields 'expect))
         (set (fields (or (section 'set parts) '()) set-fields 'set))
         (why (section 'why parts)))
    (unless (null? unknown) (error "unknown parts in change" (cadr form) unknown))
    (unless (assq 'account expect) (error "expect needs the account the split is in now" (cadr form)))
    (when (null? set) (error "set: nothing to change" (cadr form)))
    (when (and (assq 'account set) (assq 'account-name set))
      (error "set: account or account-name, not both" (cadr form)))
    (let ((amount (assq 'amount expect)))
      (when (and amount (not (decimal->exact (cdr amount))))
        (error "expect: amount isn't a decimal number" (cdr amount))))
    (make-change (cadr form)
                 (map (lambda (e) (if (eq? (car e) 'amount) (cons 'amount (decimal->exact (cdr e))) e))
                      expect)
                 set
                 (and why (pair? why) (string? (car why)) (car why))
                 form)))

(define (read-proposal port)
  "the changes in the forms read from PORT"
  (let loop ((changes '()))
    (let ((form (read port)))
      (if (eof-object? form)
          (reverse changes)
          (loop (cons (parse-change form) changes))))))

(define (check-change change observed)
  "#f if CHANGE may be applied to a split that looks like OBSERVED (an
alist of the fields in expect-fields, or #f if there's no such split),
else why not, as a string"
  (if (not observed)
      (format #f "no split ~a in account ~a" (change-guid change)
              (assq-ref (change-expect change) 'account))
      (let ((diff (find (lambda (e)
                          (let ((now (assq-ref observed (car e))))
                            (not (if (number? (cdr e))
                                     (and (number? now) (= now (cdr e)))
                                     (equal? now (cdr e))))))
                        (change-expect change))))
        (and diff
             (format #f "~a is ~s, not ~s" (car diff)
                     (assq-ref observed (car diff)) (cdr diff))))))

(define (change-summary change observed)
  "one line: the split as it is, then what would change"
  (let* ((get (lambda (k) (or (assq-ref observed k) (assq-ref (change-expect change) k))))
         (amount (get 'amount))
         (set (change-set change))
         (to (lambda (k label)
               (let ((v (assq-ref set k)))
                 (and v (format #f "~a → ~a" label v))))))
    (string-join
     (filter-map identity
                 (list (get 'date)
                       (get 'description)
                       (and amount (format #f "~,2f" amount))
                       (string-append
                        (string-join (filter-map identity
                                                 (list (or (to 'account (get 'account))
                                                           (to 'account-name (get 'account)))
                                                       (to 'description "desc")
                                                       (to 'memo "memo")))
                                     "; ")
                        (if (change-why change) (string-append "  (" (change-why change) ")") ""))))
     "  ")))

(define (write-outcome port proposal applied declined skipped)
  "the outcome as forms: (applied FORM), (declined FORM), (skipped
REASON FORM); SKIPPED holds (change . reason) pairs"
  (format port ";; outcome of ~a~%;; ~a applied, ~a declined, ~a skipped~%~%"
          proposal (length applied) (length declined) (length skipped))
  (for-each (lambda (c) (pretty-print `(applied ,(change-form c)) port)) applied)
  (for-each (lambda (c) (pretty-print `(declined ,(change-form c)) port)) declined)
  (for-each (lambda (s) (pretty-print `(skipped ,(cdr s) ,(change-form (car s))) port)) skipped))
