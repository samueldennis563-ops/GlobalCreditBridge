(define-constant ERR-INVALID-TRANSFER u3000)
(define-constant ERR-COMPLIANCE-FAILED u3001)
(define-constant ERR-TRANSFER-NOT-FOUND u3002)
(define-constant ERR-NOT-ORIGINATOR u3003)
(define-constant ERR-NOT-APPROVER u3004)
(define-constant ERR-AMOUNT-MISMATCH u3005)
(define-constant ERR-EXPIRED-TRANSFER u3006)
(define-constant ERR-INSUFFICIENT-BALANCE u3007)
(define-constant ERR-UNAUTHORIZED-ISSUER u3008)
(define-constant ERR-INVALID-CREDIT-ID u3009)
(define-constant ERR-TRANSFER-ALREADY-PROCESSED u3010)
(define-constant ERR-INVALID-RECIPIENT u3011)
(define-constant ERR-MAX-TRANSFERS-EXCEEDED u3012)
(define-constant ERR-INVALID-FEE u3013)
(define-constant ERR-ORACLE-FAILURE u3014)

(define-data-var transfer-fee uint u10)
(define-data-var max-transfers uint u10000)
(define-data-var oracle-contract (optional principal) none)
(define-data-var next-transfer-id uint u0)

(define-map transfers
  uint
  {
    credit-id: (string-ascii 64),
    from: principal,
    to: principal,
    amount: uint,
    timestamp: uint,
    expiry: uint,
    status: (string-ascii 10),
    fee-paid: bool,
    originator: principal,
    approvers: (list 10 principal)
  }
)

(define-map processed-transfers (string-ascii 64) bool)

(define-map transfer-balances {from: principal, to: principal} uint)

(define-map credit-to-transfer (string-ascii 64) uint)

(define-read-only (get-transfer (id uint))
  (map-get? transfers id)
)

(define-read-only (get-transfer-balance (from principal) (to principal))
  (default-to u0 (map-get? transfer-balances {from: from, to: to}))
)

(define-read-only (is-transfer-processed (credit-id (string-ascii 64)))
  (default-to false (map-get? processed-transfers credit-id))
)

(define-private (validate-credit-id (id (string-ascii 64)))
  (if (and (> (len id) u0) (<= (len id) u64))
      (ok true)
      (err ERR-INVALID-CREDIT-ID))
)

(define-private (validate-amount (amt uint))
  (if (> amt u0)
      (ok true)
      (err ERR-AMOUNT-MISMATCH))
)

(define-private (validate-principal (p principal))
  (if (not (is-eq p tx-sender))
      (ok true)
      (err ERR-NOT-ORIGINATOR))
)

(define-private (validate-expiry (exp uint))
  (if (> exp block-height)
      (ok true)
      (err ERR-EXPIRED-TRANSFER))
)

(define-private (validate-status (status (string-ascii 10)))
  (if (or (is-eq status "pending") (is-eq status "approved") (is-eq status "rejected") (is-eq status "cancelled"))
      (ok true)
      (err ERR-INVALID-STATUS))
)

(define-private (validate-oracle)
  (if (is-some (var-get oracle-contract))
      (ok true)
      (err ERR-ORACLE-FAILURE))
)

(define-private (pay-fee (payer principal) (fee uint))
  (stx-transfer? fee payer (as-contract tx-sender))
)

(define-public (set-oracle-contract (oracle principal))
  (begin
    (asserts! (is-eq tx-sender (contract-caller)) (err ERR-NOT-APPROVER))
    (asserts! (is-none (var-get oracle-contract)) (err ERR-ORACLE-FAILURE))
    (var-set oracle-contract (some oracle))
    (ok true)
  )
)

(define-public (set-transfer-fee (new-fee uint))
  (begin
    (asserts! (is-eq tx-sender (contract-caller)) (err ERR-NOT-APPROVER))
    (asserts! (>= new-fee u0) (err ERR-INVALID-FEE))
    (var-set transfer-fee new-fee)
    (ok true)
  )
)

(define-public (initiate-transfer
  (credit-id (string-ascii 64))
  (amount uint)
  (recipient principal)
  (expiry uint)
)
  (let (
        (next-id (var-get next-transfer-id))
        (current-max (var-get max-transfers))
        (oracle (var-get oracle-contract))
      )
    (asserts! (< next-id current-max) (err ERR-MAX-TRANSFERS-EXCEEDED))
    (try! (validate-credit-id credit-id))
    (try! (validate-amount amount))
    (try! (validate-expiry expiry))
    (asserts! (not (is-transfer-processed credit-id)) (err ERR-TRANSFER-ALREADY-PROCESSED))
    (asserts! (is-some oracle) (err ERR-ORACLE-FAILURE))
    (let ((oracle-principal (unwrap! oracle (err ERR-ORACLE-FAILURE))))
      (try! (pay-fee tx-sender (var-get transfer-fee)))
    )
    (map-set transfers next-id
      {
        credit-id: credit-id,
        from: tx-sender,
        to: recipient,
        amount: amount,
        timestamp: block-height,
        expiry: expiry,
        status: "pending",
        fee-paid: true,
        originator: tx-sender,
        approvers: (list )
      }
    )
    (map-set credit-to-transfer credit-id next-id)
    (map-set processed-transfers credit-id true)
    (var-set next-transfer-id (+ next-id u1))
    (print { event: "transfer-initiated", id: next-id })
    (ok next-id)
  )
)

(define-public (approve-transfer (transfer-id uint) (approver principal))
  (let ((transfer (map-get? transfers transfer-id)))
    (match transfer
      t
        (begin
          (try! (validate-status (get status t)))
          (asserts! (is-eq (get status t) "pending") (err ERR-TRANSFER-ALREADY-PROCESSED))
          (asserts! (is-eq approver (unwrap! (var-get oracle-contract) (err ERR-ORACLE-FAILURE))) (err ERR-NOT-APPROVER))
          (let (
                (new-approvers (unwrap! (as-max-len? (append (get approvers t) approver) u10) (err ERR-NOT-APPROVER)))
                (updated-transfer (merge t {approvers: new-approvers, status: "approved"}))
              )
            (map-set transfers transfer-id updated-transfer)
            (try! (as-contract (contract-call? .credit-token transfer (get amount t) (get from t) (get to t) none)))
            (map-set transfer-balances {from: (get from t), to: (get to t)} (+ (get-transfer-balance (get from t) (get to t)) (get amount t)))
            (print { event: "transfer-approved", id: transfer-id })
            (ok true)
          )
        )
      (err ERR-TRANSFER-NOT-FOUND)
    )
  )
)

(define-public (reject-transfer (transfer-id uint) (reason (string-ascii 100)))
  (let ((transfer (map-get? transfers transfer-id)))
    (match transfer
      t
        (begin
          (asserts! (is-eq (get status t) "pending") (err ERR-TRANSFER-ALREADY-PROCESSED))
          (asserts! (is-eq tx-sender (unwrap! (var-get oracle-contract) (err ERR-ORACLE-FAILURE))) (err ERR-NOT-APPROVER))
          (map-set transfers transfer-id (merge t {status: "rejected"}))
          (print { event: "transfer-rejected", id: transfer-id, reason: reason })
          (ok true)
        )
      (err ERR-TRANSFER-NOT-FOUND)
    )
  )
)

(define-public (cancel-transfer (transfer-id uint))
  (let ((transfer (map-get? transfers transfer-id)))
    (match transfer
      t
        (begin
          (asserts! (is-eq tx-sender (get originator t)) (err ERR-NOT-ORIGINATOR))
          (asserts! (or (is-eq (get status t) "pending") (is-eq (get status t) "rejected")) (err ERR-TRANSFER-ALREADY-PROCESSED))
          (asserts! (<= block-height (get expiry t)) (err ERR-EXPIRED-TRANSFER))
          (map-set transfers transfer-id (merge t {status: "cancelled"}))
          (print { event: "transfer-cancelled", id: transfer-id })
          (ok true)
        )
      (err ERR-TRANSFER-NOT-FOUND)
    )
  )
)

(define-public (get-next-transfer-id)
  (ok (var-get next-transfer-id))
)

(define-public (check-transfer-status (credit-id (string-ascii 64)))
  (let ((tid (map-get? credit-to-transfer credit-id)))
    (match tid
      some-tid
        (let ((transfer (map-get? transfers some-tid)))
          (match transfer
            t (ok (get status t))
            (err ERR-TRANSFER-NOT-FOUND)))
      (err ERR-TRANSFER-NOT-FOUND)))
)