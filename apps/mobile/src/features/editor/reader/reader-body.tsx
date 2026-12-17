// Cuerpo del lector en vistas nativas (RichBody + .doc-body de la web): mismo
// HTML canónico (markdownToHtml) convertido a bloques. Tipografía y espacios de
// styles.source.css: 16 px con alto de línea 1,72; títulos 1,55/1,35/1,125 rem;
// citas con borde izquierdo; código y notas destacadas en recuadro; tareas con
// casilla de 18 px en un área de 40 px; desplegables con chevron que gira 90°.
import * as Haptics from 'expo-haptics';
import { Check, ChevronRight } from 'lucide-react-native';
import { memo, useEffect, useState, type ReactNode } from 'react';
import { Linking, Pressable, Text as InlineText, View, type LayoutChangeEvent, type TextStyle } from 'react-native';
import { FadingScrollView } from '@/ui/scroll-fades';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { VoiceNoteBlock } from '@/features/voice';
import { duration, easing, useMotion } from '@/theme/motion';
import { useTokens } from '@/theme/theme';
import { fonts, radius } from '@/theme/tokens';
import { Icon, Text, toast } from '@/ui';

import type { Block, Inline, ListBlock, ListItem } from '../model/reader-model';

const BODY_SIZE = 16;
const BODY_LINE = Math.round(BODY_SIZE * 1.72);
const LIST_INDENT = 24;

type MutableTextStyle = { -readonly [K in keyof TextStyle]: TextStyle[K] };

export interface ReaderBodyProps {
  blocks: Block[];
  /** Marcar/desmarcar una tarea (índice en orden del documento). Sin esto, las casillas son de solo lectura. */
  onToggleTask?: (index: number, done: boolean) => void;
  /** Posición vertical de cada sección del índice (para «En este documento»). */
  onSectionLayout?: (section: number, y: number) => void;
}

function openLink(href: string) {
  Linking.openURL(href).catch(() => toast('No se pudo abrir el enlace. Inténtalo de nuevo.'));
}

function inlineFont(marks: { bold?: boolean; code?: boolean }, base: 'regular' | 'semibold' | 'bold') {
  if (marks.bold || base === 'bold') return fonts.sansBold;
  if (base === 'semibold') return fonts.sansSemibold;
  return fonts.sans;
}

// Los fragmentos heredan el tamaño y el interlineado de cada bloque.
// Aplicar aquí la variante body del kit restablecería incluso los títulos a 14 pt.
function Inlines({ inlines, base = 'regular', color }: { inlines: Inline[]; base?: 'regular' | 'semibold' | 'bold'; color?: string }) {
  const tokens = useTokens();
  return (
    <>
      {inlines.map((inline, index) => {
        if (inline.type === 'br') return '\n';
        const { marks } = inline;
        const style: MutableTextStyle = { fontFamily: inlineFont(marks, base) };
        if (marks.italic) style.fontStyle = 'italic';
        const decorations = [marks.underline || inline.href ? 'underline' : '', marks.strike ? 'line-through' : ''].filter(Boolean).join(' ');
        if (decorations) style.textDecorationLine = decorations as TextStyle['textDecorationLine'];
        if (marks.strike) style.color = tokens.mutedForeground;
        if (marks.code || marks.kbd) {
          style.backgroundColor = tokens.muted;
          style.fontSize = BODY_SIZE * (marks.kbd ? 0.8 : 0.9);
        }
        if (inline.href) {
          style.color = tokens.primary;
          return (
            <InlineText
              key={index}
              style={style}
              accessibilityRole="link"
              onPress={() => openLink(inline.href!)}
              suppressHighlighting={false}
            >
              {inline.text}
            </InlineText>
          );
        }
        if (color && !style.color) style.color = color;
        return (
          <InlineText key={index} style={style}>
            {inline.text}
          </InlineText>
        );
      })}
    </>
  );
}

function Paragraph({ inlines, color, style }: { inlines: Inline[]; color?: string; style?: TextStyle }) {
  const tokens = useTokens();
  return (
    <Text
      tone="inherit"
      selectable
      maxFontSizeMultiplier={2}
      style={[{ fontFamily: fonts.sans, fontSize: BODY_SIZE, lineHeight: BODY_LINE, color: color ?? tokens.foreground }, style]}
    >
      <Inlines inlines={inlines} color={color} />
    </Text>
  );
}

const HEADING_STYLE: Record<1 | 2 | 3, { size: number; line: number; top: number; bottom: number; weight: 'bold' | 'semibold'; tracking: number }> = {
  1: { size: 24.8, line: 1.2, top: 40, bottom: 12, weight: 'bold', tracking: -0.025 },
  2: { size: 21.6, line: 1.25, top: 36, bottom: 12, weight: 'bold', tracking: -0.025 },
  3: { size: 18, line: 1.3, top: 28, bottom: 8, weight: 'semibold', tracking: 0 },
};

function TaskBox({ done, disabled, onPress }: { done: boolean; disabled: boolean; onPress: () => void }) {
  const tokens = useTokens();
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked: done, disabled }}
      accessibilityLabel={done ? 'Marcar como pendiente' : 'Marcar como completado'}
      disabled={disabled}
      onPress={onPress}
      style={{ position: 'absolute', left: 0, top: 0, width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}
    >
      <View
        style={{
          width: 18,
          height: 18,
          borderRadius: radius.md,
          borderWidth: 1,
          borderColor: done ? tokens.accent : tokens.border,
          backgroundColor: done ? tokens.accent : tokens.background,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        {done ? <Icon as={Check} size={12} color="accentForeground" strokeWidth={3} /> : null}
      </View>
    </Pressable>
  );
}

function ListView({ list, depth, onToggleTask }: { list: ListBlock; depth: number; onToggleTask?: ReaderBodyProps['onToggleTask'] }) {
  const tokens = useTokens();
  return (
    <View style={{ marginTop: depth ? 0 : 16, marginBottom: depth ? 0 : 24, paddingLeft: list.checklist ? 0 : LIST_INDENT }}>
      {list.items.map((item: ListItem, index) => {
        if (list.checklist) {
          const done = Boolean(item.done);
          return (
            <View key={index}>
              <View style={{ minHeight: 44, paddingVertical: 10, paddingLeft: 44 }}>
                <TaskBox
                  done={done}
                  disabled={!onToggleTask || item.checkIndex === undefined}
                  onPress={() => {
                    Haptics.selectionAsync().catch(() => {});
                    onToggleTask?.(item.checkIndex!, !done);
                  }}
                />
                <Text
                  tone="inherit"
                  selectable
                  style={{
                    fontFamily: fonts.sans,
                    fontSize: BODY_SIZE,
                    lineHeight: BODY_LINE,
                    color: done ? tokens.mutedForeground : tokens.foreground,
                    textDecorationLine: done ? 'line-through' : 'none',
                  }}
                >
                  <Inlines inlines={item.inlines} color={done ? tokens.mutedForeground : undefined} />
                </Text>
              </View>
              {item.children.map((child, childIndex) => (
                <View key={childIndex} style={{ paddingLeft: LIST_INDENT }}>
                  <ListView list={child} depth={depth + 1} onToggleTask={onToggleTask} />
                </View>
              ))}
            </View>
          );
        }
        const marker = list.ordered ? `${list.start + index}.` : depth % 3 === 0 ? '•' : depth % 3 === 1 ? '◦' : '▪';
        return (
          <View key={index} style={{ marginVertical: 8 }}>
            <View style={{ flexDirection: 'row' }}>
              <Text
                tone="inherit"
                style={{ position: 'absolute', left: -LIST_INDENT, width: LIST_INDENT - 6, textAlign: 'right', fontFamily: fonts.sans, fontSize: BODY_SIZE, lineHeight: BODY_LINE, color: tokens.mutedForeground }}
                accessibilityElementsHidden
                importantForAccessibility="no"
              >
                {marker}
              </Text>
              <Text tone="inherit" selectable style={{ flex: 1, fontFamily: fonts.sans, fontSize: BODY_SIZE, lineHeight: BODY_LINE, color: tokens.foreground }}>
                <Inlines inlines={item.inlines} />
              </Text>
            </View>
            {item.children.map((child, childIndex) => (
              <ListView key={childIndex} list={child} depth={depth + 1} onToggleTask={onToggleTask} />
            ))}
          </View>
        );
      })}
    </View>
  );
}

function Spoiler({ summary, children }: { summary: string; children: ReactNode }) {
  const tokens = useTokens();
  const motion = useMotion();
  const [open, setOpen] = useState(false);
  const rotation = useSharedValue(0);
  useEffect(() => {
    rotation.value = withTiming(open ? 90 : 0, motion.timing(duration.fast, easing.smoothOut));
  }, [motion, open, rotation]);
  const chevron = useAnimatedStyle(() => ({ transform: [{ rotate: `${rotation.value}deg` }] }));
  return (
    <View style={{ marginVertical: 24, borderWidth: 1, borderColor: tokens.border, borderRadius: radius.xl, backgroundColor: tokens.muted, overflow: 'hidden' }}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(value => !value)}
        style={{
          minHeight: 44,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
          paddingHorizontal: 16,
          borderBottomWidth: open ? 1 : 0,
          borderBottomColor: tokens.border,
        }}
      >
        <Animated.View style={chevron}>
          <Icon as={ChevronRight} size={16} color="mutedForeground" />
        </Animated.View>
        <Text weight="bold" style={{ fontSize: 14, flex: 1 }}>{summary || 'Detalles'}</Text>
      </Pressable>
      {open ? <View style={{ paddingHorizontal: 16, paddingBottom: 16 }}>{children}</View> : null}
    </View>
  );
}

function Table({ head, rows }: { head: Inline[][] | null; rows: Inline[][][] }) {
  const tokens = useTokens();
  const columns = Math.max(head?.length ?? 0, ...rows.map(row => row.length), 1);
  const width = Math.max(100, columns * 120);
  const cell = (inlines: Inline[], key: number, header: boolean) => (
    <View
      key={key}
      style={{ flex: 1, padding: 12, borderRightWidth: key < columns - 1 ? 1 : 0, borderColor: tokens.border, backgroundColor: header ? tokens.muted : undefined }}
    >
      <Text tone="inherit" selectable style={{ fontFamily: header ? fonts.sansBold : fonts.sans, fontSize: 14, lineHeight: 20, color: tokens.foreground }}>
        <Inlines inlines={inlines} base={header ? 'bold' : 'regular'} />
      </Text>
    </View>
  );
  const allRows = [...(head ? [{ cells: head, header: true }] : []), ...rows.map(cells => ({ cells, header: false }))];
  return (
    <FadingScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginVertical: 24 }} contentContainerStyle={{ minWidth: '100%' }}>
      <View style={{ minWidth: '100%', width: columns > 3 ? width : undefined, flexGrow: 1, borderWidth: 1, borderColor: tokens.border }} accessibilityRole="grid">
        {allRows.map((row, rowIndex) => (
          <View key={rowIndex} style={{ flexDirection: 'row', borderTopWidth: rowIndex ? 1 : 0, borderColor: tokens.border }}>
            {Array.from({ length: columns }, (_, index) => cell(row.cells[index] || [], index, row.header))}
          </View>
        ))}
      </View>
    </FadingScrollView>
  );
}

function BlockView({ block, nested, first, onToggleTask, onSectionLayout }: { block: Block; nested: boolean; first: boolean } & Omit<ReaderBodyProps, 'blocks'>) {
  const tokens = useTokens();
  // .doc-body > :first-child { margin-top: 0 }
  const top = (value: number) => (first ? 0 : value);
  switch (block.type) {
    case 'paragraph':
      return <Paragraph inlines={block.inlines} style={{ marginTop: top(16), marginBottom: 16 }} />;
    case 'heading': {
      const spec = HEADING_STYLE[block.level];
      const onLayout = block.section !== undefined && onSectionLayout
        ? (event: LayoutChangeEvent) => onSectionLayout(block.section!, event.nativeEvent.layout.y)
        : undefined;
      return (
        <View onLayout={onLayout}>
          <Text
            accessibilityRole="header"
            tone="inherit"
            selectable
            maxFontSizeMultiplier={1.6}
            style={{
              marginTop: top(spec.top),
              marginBottom: spec.bottom,
              fontFamily: spec.weight === 'bold' ? fonts.sansBold : fonts.sansSemibold,
              fontSize: spec.size,
              lineHeight: Math.round(spec.size * spec.line),
              letterSpacing: spec.size * spec.tracking,
              color: tokens.foreground,
            }}
          >
            <Inlines inlines={block.inlines} base={spec.weight} />
          </Text>
        </View>
      );
    }
    case 'blockquote':
      return (
        <View style={{ marginTop: top(24), marginBottom: 24, paddingLeft: 16, borderLeftWidth: 2, borderLeftColor: tokens.border }}>
          <Blocks blocks={block.blocks} nested color={tokens.mutedForeground} onToggleTask={onToggleTask} />
        </View>
      );
    case 'callout':
      return (
        <View style={{ marginTop: top(24), marginBottom: 24, padding: 16, borderWidth: 1, borderColor: tokens.border, borderRadius: radius.xl, backgroundColor: tokens.muted }}>
          <Paragraph inlines={block.inlines} />
        </View>
      );
    case 'hr':
      return <View accessibilityRole="none" style={{ height: 1, backgroundColor: tokens.border, marginTop: top(36), marginBottom: 36 }} />;
    case 'code':
      return (
        <View style={{ marginTop: top(24), marginBottom: 24, padding: 16, borderWidth: 1, borderColor: tokens.border, borderRadius: radius.xl, backgroundColor: tokens.muted }}>
          <Text tone="inherit" selectable style={{ fontFamily: fonts.sans, fontSize: 13, lineHeight: 21, color: tokens.foreground }}>
            {block.text}
          </Text>
        </View>
      );
    case 'list':
      return (
        <View style={first ? { marginTop: -16 } : undefined}>
          <ListView list={block} depth={0} onToggleTask={onToggleTask} />
        </View>
      );
    case 'spoiler':
      return (
        <Spoiler summary={block.summary}>
          <Blocks blocks={block.blocks} nested onToggleTask={onToggleTask} />
        </Spoiler>
      );
    case 'table':
      return <Table head={block.head} rows={block.rows} />;
    case 'voice':
      return (
        <View style={{ marginTop: top(16), marginBottom: 16 }}>
          <VoiceNoteBlock noteId={block.id} name={block.name} />
        </View>
      );
    default:
      return null;
  }
}

function Blocks({ blocks, nested = false, color, onToggleTask, onSectionLayout }: ReaderBodyProps & { nested?: boolean; color?: string }) {
  return (
    <>
      {blocks.map((block, index) =>
        block.type === 'paragraph' && color ? (
          <Paragraph key={index} inlines={block.inlines} color={color} style={{ marginTop: index ? 16 : 0, marginBottom: 16 }} />
        ) : (
          <BlockView key={index} block={block} nested={nested} first={index === 0} onToggleTask={onToggleTask} onSectionLayout={onSectionLayout} />
        ),
      )}
    </>
  );
}

export const ReaderBody = memo(function ReaderBody({ blocks, onToggleTask, onSectionLayout }: ReaderBodyProps) {
  return (
    <View accessibilityLabel="Contenido del documento">
      <Blocks blocks={blocks} onToggleTask={onToggleTask} onSectionLayout={onSectionLayout} />
    </View>
  );
});
