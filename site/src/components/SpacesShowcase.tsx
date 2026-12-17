import {LockKeyhole, Users, Hash} from 'lucide-react';
import {Shot} from '@/components/Shot';

const spaces = [
  {name: 'personal', icon: LockKeyhole, label: 'Personal',
    body: 'Escribe notas y guarda borradores que solo tú puedes leer.',
    alt: 'Documentos de Sofía en Personal, con notas de la semana y preguntas para su próxima entrevista.'},
  {name: 'invitacion', icon: Users, label: 'Invitación',
    body: 'Invita a otras personas y elige quién puede leer o editar tus documentos.',
    alt: 'Permisos del espacio Investigación. Camila puede editar y Josefina solo puede leer.'},
  {name: 'documento', icon: Hash, label: 'Discord',
    body: 'Comparte documentos, reuniones y tareas con quienes tienen acceso al canal.',
    alt: 'Documento del canal con una tabla de riesgos, responsables y próximos pasos.'},
] as const;

// Native radio controls keep the comparison usable before hydration and without scripts.
export function SpacesShowcase() {
  return (
    <div className="space-picker">
      <h2 id="spaces-title">Tú eliges con quién compartir<span className="heading-stop">.</span></h2>
      <fieldset>
        <legend className="sr-only">Elige un espacio para ver su captura</legend>
        {spaces.map(({name, label, icon: Icon}, index) => (
          <label key={name}>
            <input className="sr-only" type="radio" name="space" value={name} defaultChecked={index === 0}
              aria-controls={'example-' + name} aria-describedby={'description-' + name} />
            <Icon size={18} aria-hidden="true" />
            {label}
          </label>
        ))}
        {/* Clip the ink and its label together so contrast holds as the selection slides. */}
        <div className="space-highlight" aria-hidden="true">
          {spaces.map(({name, label, icon: Icon}) => (
            <span key={name}><Icon size={18} />{label}</span>
          ))}
        </div>
      </fieldset>
      <div className="space-preview">
        {spaces.map(({name, body, alt}) => (
          <div key={name} id={'example-' + name}>
            <p id={'description-' + name}>{body}</p>
            <Shot name={name} alt={alt} />
          </div>
        ))}
      </div>
    </div>
  );
}
