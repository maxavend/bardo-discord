import {useRef} from 'react';
import {Search, X} from '@keyline-icons/react';
import {InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput} from '@/components/ui/input-group';
import {cn} from '@/lib/utils';

export function SearchField({label, placeholder = label, value, onValueChange, inputRef, maxLength, className}) {
  const localRef = useRef(null);
  const field = inputRef || localRef;

  return (
    <InputGroup className={cn('bardo-search-field', className)}>
      <InputGroupAddon><Search aria-hidden="true" /></InputGroupAddon>
      <InputGroupInput
        ref={field}
        type="search"
        aria-label={label}
        autoComplete="off"
        placeholder={placeholder}
        value={value}
        maxLength={maxLength}
        onChange={event => onValueChange(event.target.value)}
      />
      {value && (
        <InputGroupAddon align="inline-end">
          <InputGroupButton size="icon-sm" data-slot="input-group-button" aria-label="Limpiar búsqueda" onClick={() => {
            onValueChange('');
            field.current?.focus();
          }}>
            <X aria-hidden="true" />
          </InputGroupButton>
        </InputGroupAddon>
      )}
    </InputGroup>
  );
}
