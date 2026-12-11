// Scan the customer's claim-code QR (or type the code) to open the order.
import { normalizeClaimCode } from '@labahub/shared';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { useRef, useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import { Banner, Button, Card, Screen, TextField } from '../../components/ui';
import type { RootScreenProps } from '../../navigation/types';
import { colors, radius, space } from '../../theme';

export function ScanScreen({ navigation }: RootScreenProps<'Scan'>) {
  const [permission, requestPermission] = useCameraPermissions();
  const [manual, setManual] = useState('');
  const [bad, setBad] = useState<string | null>(null);
  const handled = useRef(false);
  const code = normalizeClaimCode(manual);

  const open = (value: string) => {
    const normalized = normalizeClaimCode(value);
    if (!normalized) {
      setBad(`"${value.slice(0, 30)}" is not a 57 Commercial Laundry claim code`);
      return;
    }
    if (handled.current) return;
    handled.current = true; // the camera fires many times per second; open the order once
    navigation.replace('OrderDetail', { code: normalized });
  };

  const cameraUsable = Platform.OS !== 'web' && permission?.granted;
  return (
    <Screen>
      {cameraUsable ? (
        <View style={s.cameraBox}>
          <CameraView
            style={StyleSheet.absoluteFill}
            facing="back"
            barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
            onBarcodeScanned={({ data }) => open(data)}
          />
          <View style={s.frame} pointerEvents="none" />
        </View>
      ) : Platform.OS !== 'web' ? (
        <Card>
          <Text>Allow camera access to scan the QR code on the customer's claim slip or phone.</Text>
          <Button title="Allow camera" icon="camera" onPress={() => void requestPermission()} />
          {permission && !permission.canAskAgain ? <Banner tone="warning" text="Camera access is off. Turn it on in Settings, or type the code below." /> : null}
        </Card>
      ) : (
        <Banner tone="info" icon="information-circle" text="QR scanning works in the phone app. On the web, type the claim code." />
      )}
      {bad ? <Banner tone="danger" text={bad} /> : null}
      <Card>
        <TextField label="Or type the claim code" value={manual} onChangeText={(v) => setManual(v.toUpperCase())} placeholder="LND-0142"
          autoCapitalize="characters" onSubmitEditing={() => code && open(code)} />
        <Button title="Open order" disabled={!code} onPress={() => code && open(code)} />
      </Card>
    </Screen>
  );
}

const s = StyleSheet.create({
  cameraBox: { height: 320, borderRadius: radius.lg, overflow: 'hidden', backgroundColor: '#000' },
  frame: {
    position: 'absolute', top: space.xxl, bottom: space.xxl, left: '20%', right: '20%',
    borderWidth: 3, borderColor: colors.accent, borderRadius: radius.md,
  },
});
