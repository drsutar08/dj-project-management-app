import React, { useState } from 'react';
import { View, Pressable } from 'react-native';
import { T, Field, Icon, RemoveBtn, FSec, toast } from './ui';
import { useStore } from '../store';
import { useTheme } from '../theme';

// Edits one list in Settings (segments, staff roles, stock categories, expense types, bill rules) the same way as
// the Effects list: each item with ✕ to remove, a box with + to add, and "tap to add" suggestions.
// Changes are saved straight away.
export default function ListEditor({ k, title, hint, placeholder, suggestions = [], long }) {
  const c = useTheme();
  const { settings, saveSettings } = useStore();
  const [text, setText] = useState('');
  const items = settings[k] || [];
  const has = (v) => items.some((x) => x.toLowerCase() === v.toLowerCase());
  const missing = suggestions.filter((s) => !has(s));

  const add = (v) => {
    const t = String(v || '').trim().replace(/\s+/g, ' ');
    if (!t) return toast('Type something first.');
    if (has(t)) return toast('“' + t + '” is already in the list.');
    saveSettings({ [k]: [...items, t] });
    setText('');
    toast('Added ' + (long ? 'rule' : t));
  };
  const remove = (v) => { saveSettings({ [k]: items.filter((x) => x !== v) }); toast('Removed'); };

  return (
    <View style={{ gap: 10 }}>
      {title ? <FSec>{title}</FSec> : null}
      {hint ? <T muted size={12.5}>{hint}</T> : null}
      {items.length ? (
        <View style={{ gap: 2 }}>
          {items.map((it, i) => (
            <View key={it} style={{ flexDirection: 'row', alignItems: long ? 'flex-start' : 'center', gap: 8, paddingVertical: 6 }}>
              {long ? <T weight="800" color={c.accent} style={{ minWidth: 18 }}>{i + 1}.</T> : null}
              <T weight={long ? '600' : '700'} style={{ flex: 1 }} numberOfLines={long ? undefined : 1}>{it}</T>
              <RemoveBtn label={'Remove ' + it} onPress={() => remove(it)} />
            </View>
          ))}
        </View>
      ) : (
        <T muted size={13}>Nothing yet. Add one below.</T>
      )}
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 8 }}>
        <Field label={'Add to ' + (title || 'the list').toLowerCase()} value={text} onChangeText={setText} placeholder={placeholder} autoCapitalize="sentences" multiline={long} />
        <Pressable onPress={() => add(text)} accessibilityRole="button" accessibilityLabel={'Add to ' + (title || 'the list')}
          style={({ pressed }) => ({ width: 50, height: 48, borderRadius: 14, backgroundColor: c.accent, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.75 : 1 })}>
          <Icon name="add" size={26} color={c.accentInk} />
        </Pressable>
      </View>
      {missing.length ? (
        <View style={{ gap: 6 }}>
          <T muted size={12.5} weight="700">Tap to add</T>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {missing.map((s) => (
              <Pressable key={s} onPress={() => add(s)} accessibilityRole="button" accessibilityLabel={'Add ' + s}
                style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: c.surface2, borderRadius: 99, paddingHorizontal: 11, paddingVertical: 6, opacity: pressed ? 0.7 : 1 })}>
                <Icon name="add" size={14} color={c.accent} />
                <T size={12.5} weight="700" color={c.plum}>{s}</T>
              </Pressable>
            ))}
          </View>
        </View>
      ) : null}
    </View>
  );
}
