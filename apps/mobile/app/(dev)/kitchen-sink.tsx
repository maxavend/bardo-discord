// Kit de UI (solo desarrollo): todas las piezas de src/ui en claro y oscuro.
// Abre con bardo://kitchen-sink o desde Ajustes → «Kit de UI».
import { Bold, ChevronRight, Ellipsis, Italic, Mail, Plus, Search, Trash2, Underline } from 'lucide-react-native';
import { useState, type ReactNode } from 'react';
import { ScrollView, View } from 'react-native';

import { THEME_LABELS, useThemePreference, type ThemePreference } from '@/theme/theme';
import {
  AlertDialog, Avatar, AvatarBadge, AvatarGroup, Badge, Button, ButtonGroup, Calendar, Card, CardDescription, CardHeader, CardTitle,
  Checkbox, Command, ContextMenu, Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DropdownMenu, Empty,
  EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle, Field, FieldDescription, FieldError, FieldLabel, Heading, Icon, IconButton,
  Input, InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput, Kbd, Popover, Select, Separator, SheetDialog, ShimmerText,
  Skeleton, Switch, Tabs, TabsContent, TabsList, TabsTrigger, Text, Textarea, TimePicker, ToggleGroup, WorkspaceMark, RenglonVacio, toast,
} from '@/ui';
import { CalendarDaysIcon, CircleCheckIcon, Columns3Icon, FileTextIcon, HomeIcon, MicIcon } from '@/ui/animated-icons';

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View className="gap-3">
      <Text accessibilityRole="header" variant="caption" tone="muted" weight="semibold" className="uppercase">{title}</Text>
      {children}
    </View>
  );
}

const Row = ({ children }: { children: ReactNode }) => <View className="flex-row flex-wrap items-center gap-2">{children}</View>;

export default function KitchenSink() {
  const [theme, setTheme] = useThemePreference();
  const [on, setOn] = useState(true);
  const [checked, setChecked] = useState(true);
  const [tab, setTab] = useState('docs');
  const [view, setView] = useState<'list' | 'board' | 'calendar'>('board');
  const [marks, setMarks] = useState<string[]>(['bold']);
  const [dialog, setDialog] = useState(false);
  const [alert, setAlert] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [popover, setPopover] = useState(false);
  const [priority, setPriority] = useState('normal');
  const [date, setDate] = useState(new Date());
  const [play, setPlay] = useState(0);

  return (
    <ScrollView className="flex-1 bg-background" contentInsetAdjustmentBehavior="automatic" contentContainerStyle={{ padding: 16, gap: 28, paddingBottom: 80 }}>
      <Block title="Tema">
        <ToggleGroup<ThemePreference>
          accessibilityLabel="Tema"
          value={theme}
          onValueChange={setTheme}
          variant="outline"
          items={(['light', 'dark', 'system'] as const).map(value => ({ value, label: THEME_LABELS[value] }))}
        />
      </Block>

      <Block title="Tipografía">
        <Heading variant="display">Lexend display</Heading>
        <Heading>Lexend heading</Heading>
        <Text variant="title">Título de tarjeta</Text>
        <Text>Inter cuerpo: tus documentos, reuniones y tareas de cada canal.</Text>
        <Text tone="muted" variant="caption">Texto secundario · 12 px</Text>
        <Row><WorkspaceMark size={28} /><RenglonVacio /></Row>
      </Block>

      <Block title="Button">
        <Row>
          <Button haptic onPress={() => toast('Botón principal')}>Default</Button>
          <Button variant="secondary">Secondary</Button>
          <Button variant="outline">Outline</Button>
          <Button variant="ghost">Ghost</Button>
          <Button variant="destructive"><Icon as={Trash2} /> Eliminar</Button>
          <Button variant="link">Link</Button>
        </Row>
        <Row>
          <Button size="xs">xs</Button>
          <Button size="sm"><Icon as={Plus} /> sm</Button>
          <Button size="lg">lg</Button>
          <Button loading>Guardando</Button>
          <Button disabled>Deshabilitado</Button>
        </Row>
        <Row>
          <IconButton label="Buscar"><Icon as={Search} /></IconButton>
          <IconButton label="Nuevo" variant="secondary" size="icon"><Icon as={Plus} /></IconButton>
          <IconButton label="Correo" variant="outline" size="icon-lg"><Icon as={Mail} /></IconButton>
          <ButtonGroup>
            <Button variant="outline" size="sm">Ayer</Button>
            <Button variant="outline" size="sm">Hoy</Button>
            <Button variant="outline" size="sm">Mañana</Button>
          </ButtonGroup>
        </Row>
      </Block>

      <Block title="Badge y Avatar">
        <Row>
          <Badge>Default</Badge>
          <Badge variant="secondary">Secondary</Badge>
          <Badge variant="destructive">Vencida</Badge>
          <Badge variant="outline">Outline</Badge>
        </Row>
        <Row>
          <Avatar name="Maxi" size="xs" />
          <Avatar name="Camila Rojas" size="sm" />
          <Avatar name="Diego Fuentes" badge={<AvatarBadge />} />
          <Avatar name="Valentina Soto" size="lg" src="https://invalid.example/avatar.png" />
          <AvatarGroup max={3}>
            {['Maxi', 'Cami', 'Diego', 'Vale', 'Tomás'].map(name => <Avatar key={name} name={name} size="sm" />)}
          </AvatarGroup>
        </Row>
      </Block>

      <Block title="Campos">
        <Field>
          <FieldLabel>Título</FieldLabel>
          <Input placeholder="Reunión semanal" />
          <FieldDescription>Se ve en el canal de Discord.</FieldDescription>
        </Field>
        <Field invalid>
          <FieldLabel>Correo</FieldLabel>
          <Input invalid defaultValue="maxi@" keyboardType="email-address" autoCapitalize="none" />
          <FieldError>Escribe un correo válido.</FieldError>
        </Field>
        <InputGroup>
          <InputGroupAddon><Icon as={Search} /></InputGroupAddon>
          <InputGroupInput placeholder="Buscar documentos" />
          <InputGroupAddon align="inline-end"><Kbd>⌘K</Kbd></InputGroupAddon>
        </InputGroup>
        <InputGroup>
          <InputGroupInput placeholder="Nueva subtarea" />
          <InputGroupAddon align="inline-end"><InputGroupButton size="icon-xs" accessibilityLabel="Agregar"><Icon as={Plus} /></InputGroupButton></InputGroupAddon>
        </InputGroup>
        <Textarea placeholder="Notas de la reunión…" />
      </Block>

      <Block title="Switch, Checkbox, Toggle">
        <Row>
          <Switch checked={on} onCheckedChange={setOn} accessibilityLabel="Avisos" />
          <Switch size="sm" checked={!on} onCheckedChange={value => setOn(!value)} accessibilityLabel="Pequeño" />
          <Checkbox checked={checked} onCheckedChange={setChecked} accessibilityLabel="Hecha" />
          <Checkbox checked="indeterminate" accessibilityLabel="Algunas" />
          <Checkbox checked={false} invalid accessibilityLabel="Inválida" />
        </Row>
        <ToggleGroup
          accessibilityLabel="Vista"
          value={view}
          onValueChange={setView}
          items={[{ value: 'list', label: 'Lista' }, { value: 'board', label: 'Tablero' }, { value: 'calendar', label: 'Calendario' }]}
        />
        <ToggleGroup
          type="multiple"
          accessibilityLabel="Formato"
          value={marks}
          onValueChange={setMarks}
          iconOnly
          spacing={1}
          items={[
            { value: 'bold', label: 'Negrita', icon: <Icon as={Bold} /> },
            { value: 'italic', label: 'Cursiva', icon: <Icon as={Italic} /> },
            { value: 'underline', label: 'Subrayado', icon: <Icon as={Underline} /> },
          ]}
        />
      </Block>

      <Block title="Tabs">
        <Tabs value={tab} onValueChange={setTab}>
          <TabsList accessibilityLabel="Secciones">
            <TabsTrigger value="docs">Documentos</TabsTrigger>
            <TabsTrigger value="meetings">Reuniones</TabsTrigger>
            <TabsTrigger value="tasks">Tareas</TabsTrigger>
          </TabsList>
          <TabsContent value="docs"><Text tone="muted">Lista de documentos.</Text></TabsContent>
          <TabsContent value="meetings"><Text tone="muted">Próximas reuniones.</Text></TabsContent>
          <TabsContent value="tasks"><Text tone="muted">Tareas abiertas.</Text></TabsContent>
        </Tabs>
      </Block>

      <Block title="Card, Empty, Skeleton">
        <Card>
          <CardHeader>
            <CardTitle>Plan del trimestre</CardTitle>
            <CardDescription>Editado hace 2 horas por Camila</CardDescription>
          </CardHeader>
          <Separator />
          <Row><Badge variant="secondary">Canal</Badge><Text variant="caption" tone="muted">3 tareas vinculadas</Text></Row>
        </Card>
        <Empty>
          <EmptyHeader>
            <EmptyMedia><Columns3Icon size={24} /></EmptyMedia>
            <EmptyTitle>Todavía no hay tareas</EmptyTitle>
            <EmptyDescription>Crea la primera aquí o con /tarea en Discord.</EmptyDescription>
          </EmptyHeader>
          <Button size="sm"><Icon as={Plus} /> Nueva tarea</Button>
        </Empty>
        <View className="gap-2">
          <Skeleton width="60%" height={16} />
          <Skeleton width="90%" />
          <ShimmerText>Pensando…</ShimmerText>
        </View>
      </Block>

      <Block title="Íconos animados (toca para reproducir)">
        <Button variant="secondary" onPress={() => setPlay(value => value + 1)}>Reproducir</Button>
        <Row>
          <HomeIcon play={play} />
          <FileTextIcon play={play} />
          <CalendarDaysIcon play={play} />
          <Columns3Icon play={play} />
          <MicIcon play={play} />
          <CircleCheckIcon play={play} />
        </Row>
      </Block>

      <Block title="Menús nativos, Select, Popover">
        <Row>
          <DropdownMenu
            accessibilityLabel="Más acciones"
            trigger={<View className="size-9 items-center justify-center rounded-full bg-secondary"><Icon as={Ellipsis} /></View>}
            items={[
              { label: 'Renombrar', icon: 'pencil', onSelect: () => toast('Renombrar') },
              { label: 'Duplicar', icon: 'plus.square.on.square', onSelect: () => toast('Duplicar') },
              { type: 'checkbox', label: 'Fijado', icon: 'pin', checked, onCheckedChange: setChecked },
              { type: 'separator' },
              { label: 'Eliminar', icon: 'trash', destructive: true, onSelect: () => setAlert(true) },
            ]}
          />
          <ContextMenu items={[{ label: 'Copiar enlace', icon: 'link', onSelect: () => toast.success('Enlace copiado') }]}>
            <View className="rounded-2xl bg-card px-4 py-3"><Text>Mantén pulsado</Text></View>
          </ContextMenu>
          <Popover
            open={popover}
            onOpenChange={setPopover}
            trigger={<Button variant="outline" size="sm" onPress={() => setPopover(true)}>Popover</Button>}
          >
            <View className="gap-1"><Text weight="medium">Detalle</Text><Text tone="muted">Contenido en un popover nativo.</Text></View>
          </Popover>
        </Row>
        <Select
          label="Prioridad"
          value={priority}
          onValueChange={setPriority}
          options={[{ value: 'low', label: 'Baja' }, { value: 'normal', label: 'Normal' }, { value: 'high', label: 'Alta' }]}
        />
        <Select
          variant="segmented"
          accessibilityLabel="Prioridad"
          value={priority}
          onValueChange={setPriority}
          options={[{ value: 'low', label: 'Baja' }, { value: 'normal', label: 'Normal' }, { value: 'high', label: 'Alta' }]}
        />
      </Block>

      <Block title="Fecha y hora">
        <Row>
          <Calendar variant="compact" value={date} onChange={setDate} />
          <TimePicker value={date} onChange={setDate} />
        </Row>
        <Calendar value={date} onChange={setDate} />
      </Block>

      <Block title="Diálogos y avisos">
        <Row>
          <Button variant="outline" onPress={() => setDialog(true)}>Dialog</Button>
          <Button variant="destructive" onPress={() => setAlert(true)}>AlertDialog</Button>
          <Button variant="secondary" onPress={() => setSheet(true)}>Hoja</Button>
        </Row>
        <Row>
          <Button variant="ghost" onPress={() => toast('Guardado en el canal')}>toast()</Button>
          <Button variant="ghost" onPress={() => toast.success('Tarea completada')}>toast.success</Button>
          <Button variant="ghost" onPress={() => toast.error('No pudimos guardar')}>toast.error</Button>
        </Row>
      </Block>

      <Dialog open={dialog} onOpenChange={setDialog} accessibilityLabel="Renombrar documento">
        <DialogHeader>
          <DialogTitle>Renombrar documento</DialogTitle>
          <DialogDescription>El nombre nuevo se verá en el canal.</DialogDescription>
        </DialogHeader>
        <Input defaultValue="Plan del primer trimestre" autoFocus />
        <DialogFooter>
          <Button variant="outline" onPress={() => setDialog(false)}>Cancelar</Button>
          <Button onPress={() => setDialog(false)}>Guardar</Button>
        </DialogFooter>
      </Dialog>
      <AlertDialog
        open={alert}
        onOpenChange={setAlert}
        title="¿Eliminar el documento?"
        description="Se moverá a la papelera del canal durante 30 días."
        confirmLabel="Eliminar"
        onConfirm={() => toast('Documento eliminado')}
      />
      <SheetDialog open={sheet} onOpenChange={setSheet} title="Mover a…">
        <Command
          className="px-4"
          items={[
            { id: '1', label: 'general', group: 'Canales', icon: <Icon as={ChevronRight} /> },
            { id: '2', label: 'diseño', group: 'Canales', icon: <Icon as={ChevronRight} /> },
            { id: '3', label: 'Ideas sueltas', group: 'Personal', description: 'Solo tú' },
          ]}
          onSelect={item => {
            setSheet(false);
            toast(`Movido a ${item.label}`);
          }}
        />
      </SheetDialog>
    </ScrollView>
  );
}
