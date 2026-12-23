import { useMemo } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { parseMarkdown, type Span } from '../domain/markdown';
import { fonts } from './layout';
import { Body } from './primitives';
import { useTheme } from './theme';

function Spans({ spans }: { spans: Span[] }) {
  return spans.map((span, index) => (
    <Text key={index} style={span.bold ? { fontFamily: fonts.bold } : undefined}>
      {span.text}
    </Text>
  ));
}
export function Markdown({ children }: { children: string }) {
  const t = useTheme();
  const blocks = useMemo(() => parseMarkdown(children), [children]);
  return (
    <View style={{ gap: 7 }}>
      {blocks.map((block, index) =>
        block.type === 'table' ? (
          <ScrollView
            key={index}
            horizontal
            showsHorizontalScrollIndicator={false}
            style={{ flexGrow: 0 }}
            contentContainerStyle={{ alignItems: 'flex-start' }}
          >
            <View style={{ borderWidth: 1, borderColor: t.line, borderRadius: 10 }}>
              {block.rows.map((row, y) => (
                <View
                  key={y}
                  style={{ flexDirection: 'row', borderTopWidth: y ? 1 : 0, borderColor: t.line }}
                >
                  {row.map((cell, x) => (
                    <View key={x} style={{ width: 116, padding: 8 }}>
                      <Body size={12} bold={!y}>
                        <Spans spans={cell} />
                      </Body>
                    </View>
                  ))}
                </View>
              ))}
            </View>
          </ScrollView>
        ) : block.type === 'item' ? (
          <View
            key={index}
            style={{ flexDirection: 'row', gap: 7, paddingLeft: 4 + block.depth * 14 }}
          >
            <Body>{block.marker}</Body>
            <Body style={{ flex: 1 }}>
              <Spans spans={block.spans} />
            </Body>
          </View>
        ) : (
          <Body key={index} bold={block.type === 'heading'}>
            <Spans spans={block.spans} />
          </Body>
        ),
      )}
    </View>
  );
}
