;; contracts/compliance-validator.clar

(impl-trait .compliance-trait.compliance-validator-trait)

(define-constant ERR-NOT-AUTHORIZED u100)
(define-constant ERR-INVALID-COUNTRY u101)
(define-constant ERR-INVALID-PROVIDER u102)
(define-constant ERR-INVALID-RULE u103)
(define-constant ERR-KYC-FAILED u104)
(define-constant ERR-AML-FLAG u105)
(define-constant ERR-SANCTIONS-HIT u106)
(define-constant ERR-RATE-EXCEEDS-LIMIT u107)
(define-constant ERR-ORACLE-FAIL u108)
(define-constant ERR-RULE-ALREADY-EXISTS u109)
(define-constant ERR-RULE-NOT-FOUND u110)
(define-constant ERR-INVALID-THRESHOLD u111)
(define-constant ERR-INVALID-PERIOD u112)
(define-constant ERR-INVALID-CURRENCY u113)
(define-constant ERR-MAX-RULES-EXCEEDED u114)
(define-constant ERR-INVALID-STATUS u115)
(define-constant ERR-INVALID-LOCATION u116)
(define-constant ERR-INVALID-TYPE u117)

(define-data-var admin principal tx-sender)
(define-data-var next-rule-id uint u0)
(define-data-var max-rules uint u500)
(define-data-var default-threshold uint u50)
(define-data-var grace-period uint u7)
(define-data-var supported-currencies (list 50 (string-ascii 3)) (list "USD" "EUR" "GBP" "STX" "BTC"))

(define-map countries
  (string-ascii 3)
  {
    name: (string-ascii 50),
    kyc-required: bool,
    aml-level: uint,
    sanctions-list: (list 100 (string-ascii 20)),
    max-transfer-limit: uint,
    supported: bool
  }
)

(define-map providers
  (string-ascii 32)
  {
    name: (string-ascii 32),
    api-key: (string-ascii 64),
    verification-rate: uint,
    active: bool
  }
)

(define-map compliance-rules
  uint
  {
    rule-type: (string-ascii 20),
    country: (string-ascii 3),
    threshold: uint,
    period: uint,
    penalty: uint,
    timestamp: uint,
    creator: principal,
    status: bool,
    currency: (string-ascii 3),
    location: (optional (string-ascii 50)),
    description: (string-ascii 100)
  }
)

(define-map rules-by-country
  (string-ascii 3)
  (list 50 uint)
)

(define-map user-compliance
  principal
  {
    kyc-status: bool,
    aml-score: uint,
    last-check: uint,
    flagged: bool,
    country: (string-ascii 3)
  }
)

(define-read-only (get-country (code (string-ascii 3)))
  (map-get? countries code)
)

(define-read-only (get-provider (name (string-ascii 32)))
  (map-get? providers name)
)

(define-read-only (get-rule (id uint))
  (map-get? compliance-rules id)
)

(define-read-only (get-rules-by-country (code (string-ascii 3)))
  (map-get? rules-by-country code)
)

(define-read-only (get-user-compliance (user principal))
  (map-get? user-compliance user)
)

(define-read-only (is-country-supported (code (string-ascii 3)))
  (match (map-get? countries code) c (get supported c) false)
)

(define-read-only (is-currency-supported (cur (string-ascii 3)))
  (is-some (index-of (var-get supported-currencies) cur))
)

(define-private (validate-country (code (string-ascii 3)))
  (if (and (> (len code) u1) (<= (len code) u3))
      (ok true)
      (err ERR-INVALID-COUNTRY))
)

(define-private (validate-provider-name (name (string-ascii 32)))
  (if (and (> (len name) u0) (<= (len name) u32))
      (ok true)
      (err ERR-INVALID-PROVIDER))
)

(define-private (validate-rule-type (typ (string-ascii 20)))
  (if (or (is-eq typ "kyc") (is-eq typ "aml") (is-eq typ "sanctions") (is-eq typ "transfer-limit"))
      (ok true)
      (err ERR-INVALID-TYPE))
)

(define-private (validate-threshold (thresh uint))
  (if (and (> thresh u0) (<= thresh u100))
      (ok true)
      (err ERR-INVALID-THRESHOLD))
)

(define-private (validate-period (per uint))
  (if (and (> per u0) (<= per u365))
      (ok true)
      (err ERR-INVALID-PERIOD))
)

(define-private (validate-currency (cur (string-ascii 3)))
  (if (is-currency-supported cur)
      (ok true)
      (err ERR-INVALID-CURRENCY))
)

(define-private (validate-location (loc (optional (string-ascii 50))))
  (match loc some-loc (if (<= (len some-loc) u50) (ok true) (err ERR-INVALID-LOCATION)) (ok true))
)

(define-private (validate-description (desc (string-ascii 100)))
  (if (<= (len desc) u100)
      (ok true)
      (err ERR-INVALID-RULE))
)

(define-private (is-admin-or-authorized (caller principal))
  (or (is-eq caller (var-get admin)) (contract-call? .authority get-authorized caller))
)

(define-public (set-admin (new-admin principal))
  (begin
    (asserts! (is-eq tx-sender (var-get admin)) ERR-NOT-AUTHORIZED)
    (var-set admin new-admin)
    (ok true)
  )
)

(define-public (add-country
  (code (string-ascii 3))
  (name (string-ascii 50))
  (kyc-req bool)
  (aml-lvl uint)
  (sanctions (list 100 (string-ascii 20)))
  (max-limit uint)
)
  (let (
        (next-id (var-get next-rule-id))
      )
    (try! (validate-country code))
    (asserts! (is-admin-or-authorized tx-sender) ERR-NOT-AUTHORIZED)
    (asserts! (not (map-get? countries code)) ERR-RULE-ALREADY-EXISTS)
    (map-set countries code
      {
        name: name,
        kyc-required: kyc-req,
        aml-level: aml-lvl,
        sanctions-list: sanctions,
        max-transfer-limit: max-limit,
        supported: true
      }
    )
    (var-set next-rule-id (+ next-id u1))
    (ok next-id)
  )
)

(define-public (update-country
  (code (string-ascii 3))
  (kyc-req bool)
  (aml-lvl uint)
  (max-limit uint)
)
  (let ((country (map-get? countries code)))
    (match country
      c
        (begin
          (asserts! (is-admin-or-authorized tx-sender) ERR-NOT-AUTHORIZED)
          (map-set countries code
            {
              name: (get name c),
              kyc-required: kyc-req,
              aml-level: aml-lvl,
              sanctions-list: (get sanctions-list c),
              max-transfer-limit: max-limit,
              supported: (get supported c)
            }
          )
          (ok true)
        )
      (err ERR-RULE-NOT-FOUND)
    )
  )
)

(define-public (add-provider
  (name (string-ascii 32))
  (api-key (string-ascii 64))
  (rate uint)
)
  (begin
    (try! (validate-provider-name name))
    (asserts! (is-admin-or-authorized tx-sender) ERR-NOT-AUTHORIZED)
    (asserts! (not (map-get? providers name)) ERR-RULE-ALREADY-EXISTS)
    (map-insert providers name
      {
        name: name,
        api-key: api-key,
        verification-rate: rate,
        active: true
      }
    )
    (ok true)
  )
)

(define-public (deactivate-provider (name (string-ascii 32)))
  (let ((prov (map-get? providers name)))
    (match prov
      p
        (begin
          (asserts! (is-admin-or-authorized tx-sender) ERR-NOT-AUTHORIZED)
          (map-set providers name (merge p {active: false}))
          (ok true)
        )
      (err ERR-RULE-NOT-FOUND)
    )
  )
)

(define-public (create-compliance-rule
  (typ (string-ascii 20))
  (country (string-ascii 3))
  (thresh uint)
  (per uint)
  (penalty uint)
  (cur (string-ascii 3))
  (loc (optional (string-ascii 50)))
  (desc (string-ascii 100))
)
  (let (
        (next-id (var-get next-rule-id))
        (current-max (var-get max-rules))
      )
    (asserts! (< next-id current-max) ERR-MAX-RULES-EXCEEDED)
    (try! (validate-rule-type typ))
    (try! (validate-country country))
    (try! (validate-threshold thresh))
    (try! (validate-period per))
    (try! (validate-currency cur))
    (try! (validate-location loc))
    (try! (validate-description desc))
    (asserts! (is-admin-or-authorized tx-sender) ERR-NOT-AUTHORIZED)
    (map-set compliance-rules next-id
      {
        rule-type: typ,
        country: country,
        threshold: thresh,
        period: per,
        penalty: penalty,
        timestamp: block-height,
        creator: tx-sender,
        status: true,
        currency: cur,
        location: loc,
        description: desc
      }
    )
    (let (
          (existing-rules (default-to (list) (map-get? rules-by-country country)))
          (new-list (unwrap! (as-max-len? (append existing-rules next-id) u50) ERR-RULE-NOT-FOUND))
        )
      (map-set rules-by-country country new-list)
    )
    (var-set next-rule-id (+ next-id u1))
    (print { event: "rule-created", id: next-id })
    (ok next-id)
  )
)

(define-public (update-rule-status (id uint) (new-status bool))
  (let ((rule (map-get? compliance-rules id)))
    (match rule
      r
        (begin
          (asserts! (is-eq (get creator r) tx-sender) ERR-NOT-AUTHORIZED)
          (map-set compliance-rules id (merge r {status: new-status}))
          (ok true)
        )
      (err ERR-RULE-NOT-FOUND)
    )
  )
)

(define-public (validate-kyc (user principal) (country (string-ascii 3)))
  (let (
        (user-comp (default-to {kyc-status: false, aml-score: u0, last-check: u0, flagged: false, country: country} (map-get? user-compliance user)))
        (cntry (unwrap! (map-get? countries country) ERR-INVALID-COUNTRY))
      )
    (if (get kyc-required cntry)
        (if (or (not (get kyc-status user-comp)) (> block-height (+ (get last-check user-comp) (var-get grace-period))))
            (begin
              (let (
                    (oracle-res (contract-call? .oracle get-kyc-result user country))
                  )
                (match oracle-res
                  ok-res
                    (if (>= (get score ok-res) (var-get default-threshold))
                        (begin
                          (map-set user-compliance user
                            {
                              kyc-status: true,
                              aml-score: (get score ok-res),
                              last-check: block-height,
                              flagged: false,
                              country: country
                            }
                          )
                          (ok true)
                        )
                        (err ERR-KYC-FAILED)
                    )
                  (err ERR-ORACLE-FAIL)
                )
              )
            )
            (ok (get kyc-status user-comp))
          )
        (ok true)
    )
  )
)

(define-public (validate-transfer (from principal) (to principal) (amount uint) (currency (string-ascii 3)))
  (let (
        (from-comp (unwrap! (map-get? user-compliance from) ERR-KYC-FAILED))
        (to-comp (unwrap! (map-get? user-compliance to) ERR-KYC-FAILED))
        (from-cntry (get country from-comp))
        (to-cntry (get country to-comp))
        (rules-from (get-rules-by-country from-cntry))
        (rules-to (get-rules-by-country to-cntry))
      )
    (try! (validate-kyc from from-cntry))
    (try! (validate-kyc to to-cntry))
    (asserts! (not (get flagged from-comp)) ERR-AML-FLAG)
    (asserts! (not (get flagged to-comp)) ERR-AML-FLAG)
    (fold
      (lambda (rule-id acc)
        (match acc
          ok-val
            (let ((rule (unwrap! (get-rule rule-id) ok-val)))
              (if (and (get status rule) (is-eq (get currency rule) currency))
                  (if (> amount (* (get threshold rule) (get period rule)))
                      (err ERR-RATE-EXCEEDS-LIMIT)
                      ok-val
                  )
                  ok-val
              )
            )
          err-val err-val
        )
      )
      (append rules-from rules-to)
      (ok true)
    )
  )
)

(define-public (check-sanctions (user principal) (country (string-ascii 3)))
  (let (
        (cntry (unwrap! (map-get? countries country) ERR-INVALID-COUNTRY))
        (sanctions (get sanctions-list cntry))
        (oracle-res (contract-call? .oracle check-sanctions user sanctions))
      )
    (match oracle-res
      ok-res
        (if (get hit ok-res)
            (begin
              (map-set user-compliance user
                (merge (unwrap! (map-get? user-compliance user) {kyc-status: false, aml-score: u0, last-check: u0, flagged: true, country: country})
                  {flagged: true}
                )
              )
              (err ERR-SANCTIONS-HIT)
            )
            (ok true)
        )
      (err ERR-ORACLE-FAIL)
    )
  )
)

(define-public (flag-user-aml (user principal) (score uint))
  (begin
    (asserts! (is-admin-or-authorized tx-sender) ERR-NOT-AUTHORIZED)
    (if (> score u70)
        (begin
          (map-set user-compliance user
            {
              kyc-status: (get kyc-status (default-to {kyc-status: false, aml-score: u0, last-check: u0, flagged: false, country: "UNK"} (map-get? user-compliance user))),
              aml-score: score,
              last-check: block-height,
              flagged: true,
              country: (get country (default-to {kyc-status: false, aml-score: u0, last-check: u0, flagged: false, country: "UNK"} (map-get? user-compliance user)))
            }
          )
          (ok true)
        )
        (ok false)
    )
  )
)

(define-public (get-rule-count)
  (ok (var-get next-rule-id))
)