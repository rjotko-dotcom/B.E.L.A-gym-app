/* The Planner (18.0). Stub frame. */
(function () {
  'use strict';
  function create(ctx, life) {
    let view = 'day';
    const goals = window.BelaPlannerGoals.create(ctx, life);
    function show(v) { if (['day', 'month', 'goals', 'year'].includes(v)) view = v; }
    function render(root) {
      root.innerHTML = '<div class="page-head"><div><h2>Planner</h2></div></div><div class="seg" id="plnSeg">' +
        ['day', 'month', 'goals', 'year'].map((v) => '<button data-v="' + v + '" class="' + (v === view ? 'is-on' : '') + '">' + v[0].toUpperCase() + v.slice(1) + '</button>').join('') + '</div><div id="plnBody"></div>';
      const S = ctx.snapshot(), body = root.querySelector('#plnBody');
      if (view === 'goals') { body.innerHTML = goals.goalsHTML(S); goals.wireGoals(body, S); }
      if (view === 'year') { body.innerHTML = goals.yearHTML(S); goals.wireYear(body, S); }
      root.querySelectorAll('[data-v]').forEach((b) => b.addEventListener('click', () => { view = b.dataset.v; ctx.render(); }));
    }
    return { render, show };
  }
  window.BelaPlanner = { create };
})();
