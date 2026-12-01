import {
  BarChart3,
  ClipboardCheck,
  ClipboardList,
  FolderOpen,
  LifeBuoy,
  Map as MapIcon,
  Settings2,
  Truck,
  type LucideIcon,
} from 'lucide-react';

/** Ancho del panel de trabajo: «normal» deja ver el mapa; «amplio» da espacio a tablas y cifras. */
export type PanelSize = 'normal' | 'amplio';

export interface Section {
  id: string;
  to: string;
  label: string;
  /** Qué se hace ahí, en pocas palabras (descripción emergente de la barra lateral). */
  hint: string;
  icon: LucideIcon;
  /** Tecla que abre la sección desde cualquier lugar (sin escribir en un campo). */
  key?: string;
  size: PanelSize;
}

// Cada sección tiene un color propio (--accent-<id>) que la identifica en la barra lateral, en la
// cabecera del panel y en sus títulos: se reconoce dónde se está sin leer.
export const SECTIONS: Section[] = [
  {
    id: 'explorar',
    to: '/bagua-master',
    label: 'Explorar',
    hint: 'El mapa: edificios, calles, predios y rutas',
    icon: MapIcon,
    key: '1',
    size: 'normal',
  },
  {
    id: 'operacion',
    to: '/bagua-master/operacion',
    label: 'Operación',
    hint: 'Cómo va el servicio hoy, pesaje y avisos',
    icon: Truck,
    key: '2',
    size: 'normal',
  },
  {
    id: 'expedientes',
    to: '/bagua-master/expedientes',
    label: 'Expedientes',
    hint: 'Predios y personas con su historial',
    icon: FolderOpen,
    key: '3',
    size: 'normal',
  },
  {
    id: 'servicios',
    to: '/bagua-master/servicios',
    label: 'Servicios',
    hint: 'Padrón de servicios, entregas y recicladores',
    icon: ClipboardList,
    key: '4',
    size: 'amplio',
  },
  {
    id: 'campo',
    to: '/bagua-master/campo',
    label: 'Campo',
    hint: 'Recorrido del promotor y ruta del vehículo',
    icon: ClipboardCheck,
    key: '5',
    size: 'normal',
  },
  {
    id: 'resultados',
    to: '/bagua-master/resultados',
    label: 'Resultados',
    hint: 'Cifras, reportes y cierre del mes',
    icon: BarChart3,
    key: '6',
    size: 'amplio',
  },
];

/** Secciones disponibles en este despliegue. */
export const AVAILABLE = SECTIONS;

export const HELP: Section = {
  id: 'ayuda',
  to: '/bagua-master/ayuda',
  label: 'Ayuda',
  hint: 'Manual por rol y atajos de teclado',
  icon: LifeBuoy,
  size: 'normal',
};

export const ADMIN: Section = {
  id: 'administracion',
  to: '/bagua-master/administracion',
  label: 'Administración',
  hint: 'Usuarios, catálogos, padrón y auditoría',
  icon: Settings2,
  size: 'amplio',
};

const ALL = [...SECTIONS, HELP, ADMIN];

/** Sección a la que pertenece una ruta; las páginas sueltas caen en Explorar. */
export function sectionFor(pathname: string): Section {
  return (
    ALL.filter((s) => s.id !== 'explorar' && pathname.startsWith(s.to)).sort(
      (a, b) => b.to.length - a.to.length,
    )[0] ?? SECTIONS[0]!
  );
}

/** Título de la pestaña del navegador y subtítulo del panel para las páginas internas. */
export function pageTitle(pathname: string): string | null {
  if (pathname.startsWith('/bagua-master/campo/ruta')) return 'Ruta del vehículo';
  if (pathname.startsWith('/bagua-master/campo/etiquetas')) return 'Etiquetas QR';
  if (pathname.startsWith('/bagua-master/expedientes/predio/')) return 'Expediente del predio';
  if (pathname.startsWith('/bagua-master/expedientes/persona/')) return 'Expediente de la persona';
  return null;
}
