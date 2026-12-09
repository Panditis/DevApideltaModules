// Sub-hubs (/sucursales, /rrhh): esconde los tiles de las subpantallas marcadas "ocultas" en /admin.
// No corta el acceso (el server sigue sirviendo la ruta). Va por CSS para cubrir también los tiles que
// la página agrega después según permisos (ej. centros de control).
fetch('/api/modulos').then(r => (r.ok ? r.json() : [])).then(mods => {
  const hrefs = (Array.isArray(mods) ? mods : []).flatMap(m => m.ocultas || []);
  if (!hrefs.length) return;
  const st = document.createElement('style');
  st.textContent = hrefs.map(h => `li:has(a[href="${CSS.escape(h)}"])`).join(',') + '{display:none!important}';
  document.head.appendChild(st);
}).catch(() => { /* sin la lista se ven todos: ocultar es cosmético */ });
