export function ExploreViews({ routesOn, onRoutes }: { routesOn: boolean; onRoutes: () => void }) {
  const view = routesOn ? 'rutas' : 'territorio';
  return (
    <nav className="bm-explore-views" aria-label="Capas del territorio">
      {['territorio', 'rutas'].map((value) => (
        <button
          key={value}
          type="button"
          data-testid={value === 'rutas' ? 'bm-rutas-boton' : undefined}
          aria-pressed={view === value}
          onClick={() => value !== view && onRoutes()}
        >
          {value === 'rutas' ? 'Rutas' : 'Calles'}
        </button>
      ))}
    </nav>
  );
}
