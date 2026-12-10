import React, { useState } from 'react';
import { View, Pressable, TextInput } from 'react-native';
import { Card, T, Btn, Chips, opts, Field, Icon, RemoveBtn, FSec, toast } from './ui';
import { useStore } from '../store';
import { useTheme } from '../theme';
import { EFFECT_SUGGESTIONS, SOUND_SUGGESTIONS, UNIT_CHOICES, addItemChange, removeItemChange, setUnitChange, setDefaultChange } from '../effects';
import { withUnit } from '../utils';

// One list (sound setup or effects): items with their unit and a remove button, an add box, and suggestions.
function ItemList({ list, title, suggestions }) {
  const c = useTheme();
  const { settings, saveSettings } = useStore();
  const [name, setName] = useState('');
  const [unit, setUnit] = useState('');
  const [edit, setEdit] = useState(null); // item whose unit is being changed
  const items = settings[list] || [];
  const units = settings.itemUnits || {};
  const defs = settings.itemDefaults || {};
  const all = [...(settings.services || []), ...(settings.soundSetup || [])].map((x) => x.toLowerCase());
  const missing = suggestions.filter((s) => !all.includes(s.toLowerCase()));

  const add = (nm, un) => {
    const r = addItemChange(settings, list, nm, un);
    if (!r) return toast('Type a name first.');
    if (r.exists) return toast('“' + r.exists + '” is already in your lists.');
    saveSettings(r.change);
    setName('');
    setUnit('');
    toast('Added ' + withUnit(r.name, un));
  };

  return (
    <View style={{ gap: 10 }}>
      <FSec>{title}</FSec>
      {items.length ? (
        <View style={{ gap: 2 }}>
          {items.map((it) => (
            <View key={it}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 6 }}>
                <T weight="700" style={{ flex: 1 }} numberOfLines={1}>{it}</T>
                <TextInput
                  defaultValue={defs[it] ? String(defs[it]) : ''}
                  onEndEditing={(e) => saveSettings(setDefaultChange(settings, it, e.nativeEvent.text))}
                  keyboardType="decimal-pad" placeholder="Default" placeholderTextColor={c.muted}
                  accessibilityLabel={'Default count for ' + it}
                  style={{ width: 70, textAlign: 'center', backgroundColor: c.surface2, color: c.fg, borderRadius: 9, paddingHorizontal: 6, paddingVertical: 5, fontSize: 13, fontWeight: '700' }} />
                <Pressable onPress={() => setEdit(edit === it ? null : it)} accessibilityRole="button" accessibilityLabel={'Unit for ' + it}
                  style={{ backgroundColor: units[it] ? c.plumBg : c.surface2, borderRadius: 9, paddingHorizontal: 10, paddingVertical: 5 }}>
                  <T size={12} weight="800" color={units[it] ? c.plum : c.muted}>{units[it] || 'Count'}</T>
                </Pressable>
                <RemoveBtn label={'Remove ' + it} onPress={() => { saveSettings(removeItemChange(settings, list, it)); toast('Removed ' + it); }} />
              </View>
              {edit === it ? (
                <View style={{ paddingBottom: 8 }}>
                  <Chips scroll options={opts(UNIT_CHOICES)} value={units[it] || ''} onChange={(v) => { saveSettings(setUnitChange(settings, it, v)); setEdit(null); }} />
                </View>
              ) : null}
            </View>
          ))}
        </View>
      ) : (
        <T muted size={13}>No items yet. Add one below.</T>
      )}
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 8 }}>
        <Field label={'Add to ' + title.toLowerCase()} value={name} onChangeText={setName} placeholder={list === 'services' ? 'e.g. Bubble machine' : 'e.g. Line array'} autoCapitalize="words" />
        <Pressable onPress={() => add(name, unit)} accessibilityRole="button" accessibilityLabel={'Add to ' + title}
          style={({ pressed }) => ({ width: 50, height: 48, borderRadius: 14, backgroundColor: c.accent, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.75 : 1 })}>
          <Icon name="add" size={26} color={c.accentInk} />
        </Pressable>
      </View>
      {name.trim() ? (
        <View style={{ gap: 6 }}>
          <T muted size={12.5} weight="700">Counted in</T>
          <Chips scroll options={opts(UNIT_CHOICES)} value={unit} onChange={setUnit} />
        </View>
      ) : null}
      {missing.length ? (
        <View style={{ gap: 6 }}>
          <T muted size={12.5} weight="700">Tap to add</T>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {missing.map((s) => (
              <Pressable key={s} onPress={() => add(s, '')} accessibilityRole="button"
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

// Settings card: the lists shown on every booking and printed on the bill.
export default function EffectsCard() {
  return (
    <Card style={{ gap: 12 }}>
      <T weight="800" size={17}>Effects & sound setup</T>
      <T muted size={13}>These appear on every booking with a count, and print in the bill’s Description. Tap the unit to change how an item is counted, like Paper Spray in Kg. Type a Default count to pre-fill it on new bookings; you can still change it on each booking.</T>
      <ItemList list="soundSetup" title="Sound setup" suggestions={SOUND_SUGGESTIONS} />
      <ItemList list="services" title="Effects" suggestions={EFFECT_SUGGESTIONS} />
    </Card>
  );
}
