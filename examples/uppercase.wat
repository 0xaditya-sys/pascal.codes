(module
  (import "env" "memory" (memory 1 1))
  (func (export "run") (param $length i32) (result i32)
    (local $i i32) (local $byte i32)
    (block $done
      (loop $next
        (br_if $done (i32.ge_u (local.get $i) (local.get $length)))
        (if (i32.and
          (i32.ge_u (local.tee $byte (i32.load8_u (local.get $i))) (i32.const 97))
          (i32.le_u (local.get $byte) (i32.const 122)))
          (then (i32.store8 (local.get $i) (i32.sub (local.get $byte) (i32.const 32)))))
        (local.set $i (i32.add (local.get $i) (i32.const 1)))
        (br $next)))
    (local.get $length)))
