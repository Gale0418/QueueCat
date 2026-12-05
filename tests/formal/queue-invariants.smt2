; Run with: z3 tests/formal/queue-invariants.smt2
; Each obligation asks whether the negation of the invariant is satisfiable.
(set-option :timeout 5000)

; Fix one normalized requested key. Matches folds in the requested E-Hentai
; mode; the first matching stored row wins even when old data has duplicates.
(declare-fun matches (Int) Bool)
(define-fun first-in-prefix ((n Int) (first Int)) Bool
  (and (<= (- 1) first)
       (< first n)
       (or (= first (- 1)) (matches first))
       (forall ((i Int))
         (=> (and (<= 0 i) (< i n) (or (= first (- 1)) (< i first)))
             (not (matches i))))))
(echo "First matching row: empty prefix")
(push)
(assert (not (first-in-prefix 0 (- 1))))
(check-sat)
(pop)

(echo "First matching row: induction step")
(push)
(declare-const n Int)
(declare-const first Int)
(assert (>= n 0))
(assert (first-in-prefix n first))
(define-fun next-first () Int (ite (and (= first (- 1)) (matches n)) n first))
(assert (not (first-in-prefix (+ n 1) next-first)))
(check-sat)
(pop)

; After the prefix scan, `missing` contains exactly those requested keys
; without an existing match. Only deletion of a present key emits a row.
(echo "First occurrence: no duplicate additions")
(push)
(declare-const existing Bool)
(declare-const missing Bool)
(declare-const emitted Int)
(declare-const next-url-has-key Bool)
(define-fun slots () Int (ite existing 0 1))
(assert (>= emitted 0))
(assert (= (+ emitted (ite missing 1 0)) slots))
(define-fun emitted-now () Bool (and missing next-url-has-key))
(define-fun next-emitted () Int (+ emitted (ite emitted-now 1 0)))
(define-fun still-missing () Bool (and missing (not emitted-now)))
(assert (not (and (<= 0 next-emitted slots)
                  (= (+ next-emitted (ite still-missing 1 0)) slots))))
(check-sat)
(pop)

; activeQueueItems requires each row to have the exact ID in its lane slot.
; Two distinct items from that lane therefore cannot both be active, assuming
; distinct assigned IDs. This does not prove how the runtime acquires a slot.
(echo "Active projection: at most one row per lane")
(push)
(declare-const slot Int)
(declare-const first-id Int)
(declare-const second-id Int)
(assert (distinct first-id second-id))
(assert (= slot first-id))
(assert (= slot second-id))
(check-sat)
(pop)

; A deliberately weaker dedupe rule has a concrete witness: the gallery IDs
; match, but the saved row uses another mode. Omitting mode would swallow it.
(echo "Counterexample: a gallery key alone cannot deduplicate both ZIP modes")
(push)
(declare-const same-key Bool)
(declare-const existing-is-archive Bool)
(declare-const requested-is-archive Bool)
(assert same-key)
(assert existing-is-archive)
(assert (not requested-is-archive))
(assert (not (and same-key (= existing-is-archive requested-is-archive))))
(check-sat)
(get-value (same-key existing-is-archive requested-is-archive))
(pop)
