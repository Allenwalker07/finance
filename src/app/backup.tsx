import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import { router } from 'expo-router';
import * as Sharing from 'expo-sharing';
import { useState } from 'react';
import { Pressable, View } from 'react-native';

import { BackupError, EncryptedBackupError, parseBackup, restoreBackup, type ParsedBackup } from '../backup/backup';
import { decryptBackup, deriveBackupKey, MIN_PASSPHRASE, WrongPassphraseError } from '../backup/crypto';
import { AppText, Button, Card, Divider, EmptyState, HeaderButton, Icon, Money, Screen, SectionHeader, TextField } from '../design/components';
import { useTheme } from '../design/ThemeProvider';
import { SPACE, TOUCH } from '../design/tokens';
import { lastBackups, listLocalBackups, markShared, writeLocalBackup } from '../features/backup/files';
import { clearBackupKey, getBackupKey, setBackupKey } from '../features/backup/keyStore';
import { getCtx, useLiveQuery } from '../state/appDb';
import { requestExitDemo, useDataSet } from '../state/dataSet';
import { showToast } from '../state/toast';

function ago(iso: string | null, now: number): string {
  if (!iso) return 'never';
  const days = Math.floor((now - Date.parse(iso)) / 86_400_000);
  return days === 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`;
}

export default function Backup() {
  const { colors } = useTheme();
  const [now] = useState(() => Date.now()); // one timestamp per visit keeps render pure
  const status = useLiveQuery(() => lastBackups(getCtx()));
  const demo = useDataSet() === 'demo';
  const [local, setLocal] = useState(() => listLocalBackups());
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<{ name: string; parsed: ParsedBackup } | null>(null);
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [locked, setLocked] = useState<{ name: string; bytes: Uint8Array } | null>(null);
  const [unlockText, setUnlockText] = useState('');
  const [protectedOn, setProtectedOn] = useState(() => getBackupKey() !== null);
  const [editingPass, setEditingPass] = useState(false);
  const [pass1, setPass1] = useState('');
  const [pass2, setPass2] = useState('');
  const [passError, setPassError] = useState<string | null>(null);

  const savePassphrase = async () => {
    if (pass1.normalize('NFKC').length < MIN_PASSPHRASE) return setPassError(`Use at least ${MIN_PASSPHRASE} characters`);
    if (pass1 !== pass2) return setPassError('The two passphrases don’t match');
    setBusy(true);
    try {
      setBackupKey(await deriveBackupKey(pass1));
      setProtectedOn(true);
      setEditingPass(false);
      setPass1('');
      setPass2('');
      showToast('New backups will be protected with your passphrase');
    } catch (e) {
      setPassError(String(e));
    } finally {
      setBusy(false);
    }
  };

  const turnOff = async () => {
    await clearBackupKey();
    setProtectedOn(false);
    showToast('New backups won’t need a passphrase. Existing protected backups still do.');
  };

  const unlock = async () => {
    if (!locked) return;
    setBusy(true);
    setError(null);
    try {
      const parsed = parseBackup(await decryptBackup(locked.bytes, unlockText));
      setPending({ name: locked.name, parsed });
      setLocked(null);
      setUnlockText('');
      setConfirm('');
    } catch (e) {
      setError(e instanceof WrongPassphraseError || e instanceof BackupError ? e.message : `Could not read this file: ${String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const share = async (uri: string, name: string) => {
    await Sharing.shareAsync(uri, { UTI: 'public.zip-archive', mimeType: 'application/zip' });
    markShared(getCtx(), name);
  };

  const backupNow = async () => {
    setBusy(true);
    setError(null);
    try {
      const { file, encrypted } = await writeLocalBackup(getCtx(), 'manual');
      setLocal(listLocalBackups());
      if (encrypted) showToast('Backup saved, protected with your passphrase');
      await share(file.uri, file.name);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  const pick = async () => {
    setError(null);
    const res = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true, type: '*/*' });
    if (res.canceled) return;
    const asset = res.assets[0];
    const bytes = new File(asset.uri).bytesSync();
    try {
      const parsed = parseBackup(bytes);
      setPending({ name: asset.name, parsed });
      setConfirm('');
    } catch (e) {
      if (e instanceof EncryptedBackupError) {
        setLocked({ name: asset.name, bytes });
        setUnlockText('');
      } else setError(e instanceof BackupError ? e.message : `Could not read this file: ${String(e)}`);
    }
  };

  const restore = async () => {
    if (!pending || confirm.trim().toUpperCase() !== 'REPLACE') return;
    setBusy(true);
    try {
      const ctx = getCtx();
      await writeLocalBackup(ctx, 'pre_restore'); // safety copy of the data being replaced
      restoreBackup(ctx, pending.parsed);
      setPending(null);
      setLocal(listLocalBackups());
      showToast('Backup restored');
      router.back();
    } catch (e) {
      setError(e instanceof BackupError ? e.message : `Restore failed, nothing was changed: ${String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  if (demo) {
    return (
      <Screen modal title="Backup & restore" headerRight={<HeaderButton title="Done" onPress={() => router.back()} />}>
        <EmptyState
          icon="theatermasks"
          title="Backups are off in the demo"
          body="Sample data is never backed up, and nothing can be restored over it. Exit the demo to back up or restore your own data."
          action={<Button title="Exit demo" variant="secondary" onPress={requestExitDemo} />}
        />
      </Screen>
    );
  }

  const m = pending?.parsed.manifest;
  return (
    <Screen
      modal
      title="Backup & restore"
      subtitle="Everything in the app, in one file."
      headerRight={
        <Pressable onPress={() => router.back()} accessibilityRole="button" accessibilityLabel="Done" style={{ minWidth: TOUCH, minHeight: TOUCH, alignItems: 'flex-end', justifyContent: 'center' }}>
          <AppText variant="bodyStrong" tone="accent">Done</AppText>
        </Pressable>
      }
    >
      <Card style={{ gap: SPACE.md }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
          <AppText variant="callout" tone="secondary">Last backup on this phone</AppText>
          <AppText variant="callout">{ago(status.lastLocal, now)}</AppText>
        </View>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
          <AppText variant="callout" tone="secondary">Last copy saved elsewhere</AppText>
          <AppText variant="callout" tone={!status.lastShared || now - Date.parse(status.lastShared) > 7 * 86_400_000 ? 'warning' : 'primary'}>
            {ago(status.lastShared, now)}
          </AppText>
        </View>
        <AppText variant="caption" tone="secondary">
          Keep a copy off this phone: one that only lives here is lost if the app is deleted.
        </AppText>
        <Button title="Back up now and share" icon="square.and.arrow.up" onPress={backupNow} loading={busy && !pending} />
      </Card>

      <SectionHeader title="Passphrase protection" />
      <Card style={{ gap: SPACE.md }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.sm }}>
          <Icon name={protectedOn ? 'lock.fill' : 'lock.open'} size={18} color={protectedOn ? colors.accent : colors.textSecondary} />
          <AppText variant="bodyStrong" style={{ flex: 1 }}>{protectedOn ? 'On: backups need your passphrase' : 'Off'}</AppText>
        </View>
        <AppText variant="caption" tone="secondary">
          {protectedOn
            ? 'Backups can’t be read without the passphrase.'
            : 'Encrypt backups so no one else can read a shared copy.'}
        </AppText>
        {editingPass ? (
          <>
            <TextField label="Passphrase" value={pass1} onChangeText={(t) => {
                setPass1(t);
                setPassError(null);
              }} autoCapitalize="none" autoCorrect={false} spellCheck={false} autoComplete="off" textContentType="none" testID="pass-1" />
            <TextField label="Type it again" value={pass2} onChangeText={(t) => {
                setPass2(t);
                setPassError(null);
              }} autoCapitalize="none" autoCorrect={false} spellCheck={false} autoComplete="off" textContentType="none" error={passError} testID="pass-2" />
            <AppText variant="caption" tone="secondary">
              Shown as you type so you can check it.
            </AppText>
            <AppText variant="caption" tone="warning">
              ⚠ If you forget this passphrase, protected backups can’t be opened by anyone. Write it down.
            </AppText>
            <Button title={protectedOn ? 'Change passphrase' : 'Turn on protection'} onPress={savePassphrase} loading={busy} />
            <Button title="Cancel" variant="ghost" onPress={() => {
                setEditingPass(false);
                setPassError(null);
              }} />
          </>
        ) : protectedOn ? (
          <View style={{ flexDirection: 'row', gap: SPACE.sm }}>
            <Button title="Change" variant="secondary" onPress={() => setEditingPass(true)} style={{ flex: 1 }} />
            <Button title="Turn off" variant="ghost" onPress={turnOff} style={{ flex: 1 }} />
          </View>
        ) : (
          <Button title="Set a passphrase…" variant="secondary" icon="lock" onPress={() => setEditingPass(true)} />
        )}
      </Card>

      <SectionHeader title="Restore" />
      {locked ? (
        <Card style={{ gap: SPACE.md }}>
          <View style={{ flexDirection: 'row', gap: SPACE.sm, alignItems: 'center' }}>
            <Icon name="lock.fill" size={18} color={colors.accent} />
            <AppText variant="bodyStrong" style={{ flex: 1 }}>This backup is protected</AppText>
          </View>
          <AppText variant="caption" tone="secondary">{locked.name}</AppText>
          <TextField label="Passphrase" value={unlockText} onChangeText={setUnlockText} secureTextEntry autoCapitalize="none" autoCorrect={false} testID="unlock-pass" />
          <Button title="Unlock" onPress={unlock} loading={busy} disabled={!unlockText} />
          <Button title="Cancel" variant="ghost" onPress={() => setLocked(null)} />
        </Card>
      ) : !pending ? (
        <Card style={{ gap: SPACE.md }}>
          <AppText variant="callout" tone="secondary">
            Restoring replaces everything in the app. Your current data is saved first.
          </AppText>
          <Button title="Choose a backup file…" variant="secondary" icon="doc" onPress={pick} />
        </Card>
      ) : (
        <Card style={{ gap: SPACE.sm }}>
          <View style={{ flexDirection: 'row', gap: SPACE.sm, alignItems: 'center' }}>
            <Icon name="checkmark.seal" size={18} color={colors.income} />
            <AppText variant="bodyStrong" style={{ flex: 1 }}>Backup verified</AppText>
          </View>
          <AppText variant="caption" tone="secondary">{pending.name}</AppText>
          <Divider />
          <Row label="Created" value={new Date(m!.createdAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })} />
          <Row label="Transactions" value={String(m!.summary.transactionCount)} />
          {m!.summary.firstDate && <Row label="Covers" value={`${m!.summary.firstDate} → ${m!.summary.lastDate}`} />}
          {m!.summary.accounts.map((a) => (
            <View key={a.id} style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
              <AppText variant="callout" tone="secondary">{a.name}</AppText>
              <Money paise={a.balance} kind="balance" variant="callout" />
            </View>
          ))}
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <AppText variant="callout">Combined</AppText>
            <Money paise={m!.summary.combinedBalance} kind="balance" variant="bodyStrong" />
          </View>
          <Divider />
          <TextField
            label="Type REPLACE to confirm"
            value={confirm}
            onChangeText={setConfirm}
            autoCapitalize="characters"
            autoCorrect={false}
            testID="restore-confirm"
          />
          <Button title="Replace all data with this backup" variant="danger" onPress={restore} disabled={confirm.trim().toUpperCase() !== 'REPLACE'} loading={busy} />
          <Button title="Cancel" variant="ghost" onPress={() => setPending(null)} />
        </Card>
      )}

      {error && (
        <AppText variant="callout" tone="expense" style={{ marginTop: SPACE.md }}>
          {`⚠ ${error}`}
        </AppText>
      )}

      {local.length > 0 && (
        <>
          <SectionHeader title="On this phone" />
          <Card style={{ gap: SPACE.xs }}>
            {local.map((b) => (
              <Pressable key={b.uri} onPress={() => share(b.uri, b.name)} accessibilityRole="button" accessibilityLabel={`Share ${b.name}`} style={{ flexDirection: 'row', alignItems: 'center', minHeight: TOUCH, gap: SPACE.sm }}>
                <Icon name="archivebox" size={18} color={colors.textSecondary} />
                <AppText variant="callout" style={{ flex: 1 }} numberOfLines={1}>{b.name.replace('.fbak', '')}</AppText>
                <AppText variant="caption" tone="secondary">{`${Math.max(1, Math.round(b.size / 1024))} KB`}</AppText>
                <Icon name="square.and.arrow.up" size={16} color={colors.accent} />
              </Pressable>
            ))}
          </Card>
        </>
      )}
    </Screen>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
      <AppText variant="callout" tone="secondary">{label}</AppText>
      <AppText variant="callout">{value}</AppText>
    </View>
  );
}
