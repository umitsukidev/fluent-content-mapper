-t1 = { -t2.kind ->
    [x] T1
   *[other] T1-other
}
    .kind = x
-t2 = { -t1.kind ->
    [x] T2
   *[other] T2-other
}
    .kind = x
-self = { -self.kind ->
    [x] Self
   *[other] Self-other
}
    .kind = x
a = { b.label }
    .label = A
b = { a.label }
    .label = B
term-pair = { -t1 } / { -self }
shared-pair = { -shared-a } / { -shared-b }
unused-a = { unused-b.label }
    .label = UNUSED_CYCLE_A_999
unused-b = { unused-a.label }
    .label = UNUSED_CYCLE_B_999
-local = { -local-back }
back = { -bridge }
    .label = Local
