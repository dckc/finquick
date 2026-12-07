;; propose-test.scm -- run with: make test
(add-to-load-path (dirname (current-filename)))
(use-modules (srfi srfi-64) (propose-lib))

(test-begin "propose")

;; Alice's books: an uncategorized payment to the food co-op, and a
;; proposal to file it under Groceries.
(define proposal-text "
;; from the rules
(split \"s1\"
  (expect (account \"9001\") (amount \"42.50\") (date \"2026-01-05\")
          (description \"ACH COOP MKT\"))
  (set (account \"5100\") (description \"Food Co-op\"))
  (why \"rule 7\"))
(split \"s2\"
  (expect (account \"9001\"))
  (set (account-name \"Expenses:Gifts\") (memo \"for Bob\")))
")

(define changes (call-with-input-string proposal-text read-proposal))

(test-equal "a proposal is its changes, in order"
  '("s1" "s2")
  (map change-guid changes))

(test-equal "amounts are exact"
  85/2
  (assq-ref (change-expect (car changes)) 'amount))

(test-equal "why is optional"
  '("rule 7" #f)
  (map change-why changes))

(test-equal "decimal->exact: no floating point"
  '(-12001/20 600 #f #f)
  (map decimal->exact '("-600.05" "600.00" "six" "(+ 1 2)")))

(define (fails? form)
  (catch #t (lambda () (parse-change form) #f) (lambda _ #t)))

(test-assert "it must say where the split is now"
  (fails? '(split "s3" (set (account "5100")))))

(test-assert "and change something"
  (fails? '(split "s3" (expect (account "9001")))))

(test-assert "only fields it knows"
  (fails? '(split "s3" (expect (account "9001")) (set (value "100")))))

(test-assert "no code: a form is read, not evaluated"
  (fails? '(split "s3" (expect (account "9001")) (set (account (string-append "51" "00"))))))

(test-assert "an amount that's a number"
  (fails? '(split "s3" (expect (account "9001") (amount "lots")) (set (account "5100")))))

(define as-is '((account . "9001") (amount . 85/2) (date . "2026-01-05")
                (description . "ACH COOP MKT") (memo . "")))

(test-equal "a split that looks as expected: go ahead"
  #f
  (check-change (car changes) as-is))

(test-equal "changed meanwhile: skip, and say why"
  "description is \"Food Co-op\", not \"ACH COOP MKT\""
  (check-change (car changes) (acons 'description "Food Co-op" as-is)))

(test-equal "moved meanwhile"
  "account is \"5100\", not \"9001\""
  (check-change (car changes) (acons 'account "5100" as-is)))

(test-equal "gone"
  "no split s1 in account 9001"
  (check-change (car changes) #f))

(test-equal "summary: what it is, then what changes"
  "2026-01-05  ACH COOP MKT  42.50  9001 → 5100; desc → Food Co-op  (rule 7)"
  (change-summary (car changes) as-is))

(test-equal "outcome: forms of the same kind, to read back"
  '((applied (split "s1" (expect (account "9001") (amount "42.50") (date "2026-01-05")
                                 (description "ACH COOP MKT"))
                    (set (account "5100") (description "Food Co-op")) (why "rule 7")))
    (skipped "gone" (split "s2" (expect (account "9001"))
                           (set (account-name "Expenses:Gifts") (memo "for Bob")))))
  (call-with-input-string
   (call-with-output-string
    (lambda (port)
      (write-outcome port "p.scm" (list (car changes)) '() (list (cons (cadr changes) "gone")))))
   (lambda (port)
     (let loop ((forms '()))
       (let ((f (read port)))
         (if (eof-object? f) (reverse forms) (loop (cons f forms))))))))

(define failures (test-runner-fail-count (test-runner-current)))
(test-end "propose")
(exit (zero? failures))
