import React from 'react';
import { Linking, Platform, Pressable, View } from 'react-native';
import { Icon, T } from './ui';
import { useStore } from '../store';
import { useTheme } from '../theme';
import { useAppInfo, VERSION_CODE } from '../saas';

// Home screen notices from the DJ Khata team (admin panel → Settings):
// "a new version is ready" and an announcement that can be dismissed.
export default function Notices() {
  const c = useTheme();
  const { settings, saveSettings } = useStore();
  const info = useAppInfo();
  if (!info) return null;
  const update = Number(info.latest_version_code) > VERSION_CODE;
  const note = info.announcement && Number(info.announcement_id) !== Number(settings.dismissedNotice || 0);
  if (!update && !note) return null;
  const open = (u) => (Platform.OS === 'web' && typeof window !== 'undefined' ? window.open(u, '_blank') : Linking.openURL(u).catch(() => {}));
  return (
    <View style={{ gap: 10 }}>
      {update ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: c.plumBg, borderRadius: 18, padding: 14 }}>
          <Icon name="arrow-up-circle-outline" size={26} color={c.plum} />
          <View style={{ flex: 1 }}>
            <T weight="800">A new version of DJ Khata is ready</T>
            <T muted size={12.5}>{info.update_note || 'Update to get the latest improvements.'}</T>
          </View>
          {info.update_url ? (
            <Pressable onPress={() => open(info.update_url)} accessibilityRole="button" style={({ pressed }) => ({ backgroundColor: c.accent, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 10, opacity: pressed ? 0.85 : 1 })}>
              <T weight="800" color={c.accentInk}>Update</T>
            </Pressable>
          ) : null}
        </View>
      ) : null}
      {note ? (
        <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 12, backgroundColor: c.heroBg, borderWidth: 1, borderColor: c.heroLine, borderRadius: 18, padding: 14 }}>
          <Icon name="megaphone-outline" size={22} color={c.accent} />
          <View style={{ flex: 1, gap: 2 }}>
            <T weight="800" size={12.5} color={c.accent}>From the DJ Khata team</T>
            <T>{info.announcement}</T>
          </View>
          <Pressable onPress={() => saveSettings({ dismissedNotice: Number(info.announcement_id) })} accessibilityRole="button" accessibilityLabel="Dismiss" hitSlop={8}
            style={{ width: 30, height: 30, borderRadius: 10, backgroundColor: c.surface, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="close" size={16} color={c.muted} />
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}
