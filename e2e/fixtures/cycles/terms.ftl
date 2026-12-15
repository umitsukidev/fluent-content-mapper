-shared-a = { -shared-b.kind ->
    [x] Shared A
   *[other] Shared A-other
}
    .kind = x
-shared-b = { -shared-a.kind ->
    [x] Shared B
   *[other] Shared B-other
}
    .kind = x
-unused-shared-a = { -unused-shared-b.kind ->
    [x] UNUSED_SHARED_CYCLE_A
   *[other] UNUSED_SHARED_CYCLE_A_OTHER
}
    .kind = x
-unused-shared-b = { -unused-shared-a.kind ->
    [x] UNUSED_SHARED_CYCLE_B
   *[other] UNUSED_SHARED_CYCLE_B_OTHER
}
    .kind = x
-bridge = { -local }
-local-back = { back.label }
