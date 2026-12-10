import React, { useState } from 'react';
import {
  Alert,
  Image,
  Pressable,
  SafeAreaView,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import * as Location from 'expo-location';
import * as ImagePicker from 'expo-image-picker';

import { Profile } from '../types/account';
import EmployeeManagement from './EmployeeManagement';
import { CompanyAttendance, EmployeeAttendance } from './Attendance';
import LiveTracking from './LiveTracking';
import { useForegroundTracking } from '../services/useForegroundTracking';
type Tab = 'Home' | 'Attendance' | 'Live Tracking' | 'Visits' | 'Notices' | 'Chat' | 'Admin';
type Visit = { id: number; store: string; time: string; location: string; imageUri: string };
type Notice = { id: number; title: string; createdAt: string };
type Room = { id: string; name: string; kind: 'direct' | 'group' };
type ChatMessage = { id: number; roomId: string; from: string; text: string; time: string };

const starterNotices: Notice[] = [
  { id: 1, title: 'Welcome to the FieldTrack demo.', createdAt: 'Sample notice' },
  { id: 2, title: 'Store visits should include a photo and GPS location.', createdAt: 'Sample notice' },
];
const starterRooms: Room[] = [
  { id: 'team', name: 'Field Sales Team', kind: 'group' },
  { id: 'direct', name: 'Office Support (demo)', kind: 'direct' },
];

function ActionButton({ label, onPress, secondary = false, disabled = false }: {
  label: string;
  onPress: () => void;
  secondary?: boolean;
  disabled?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={[styles.button, secondary && styles.buttonSecondary, disabled && styles.buttonDisabled]}
    >
      <Text style={[styles.buttonText, secondary && styles.buttonSecondaryText]}>{label}</Text>
    </Pressable>
  );
}

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={styles.panel}>
      <Text style={styles.panelTitle}>{title}</Text>
      {children}
    </View>
  );
}

export default function DemoApp({ profile, logout }: { profile: Profile; logout: () => void }) {
  const role = profile.role;
  const tracking = useForegroundTracking(profile);
  const [tab, setTab] = useState<Tab>('Home');
  const [storeName, setStoreName] = useState('');
  const [photoUri, setPhotoUri] = useState<string | null>(null);
  const [visits, setVisits] = useState<Visit[]>([]);
  const [notices, setNotices] = useState<Notice[]>(starterNotices);
  const [noticeText, setNoticeText] = useState('');
  const [rooms, setRooms] = useState<Room[]>(starterRooms);
  const [roomId, setRoomId] = useState('team');
  const [groupName, setGroupName] = useState('');
  const [messageText, setMessageText] = useState('');
  const [messages, setMessages] = useState<ChatMessage[]>([
    { id: 1, roomId: 'team', from: 'Demo Admin', text: 'Welcome to the field team group.', time: 'Sample message' },
  ]);

  const now = () => new Date().toLocaleString();
  const currentPerson = profile.displayName;

  async function readLocation(): Promise<string | null> {
    try {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (permission.status !== 'granted') {
        Alert.alert('Permission needed', 'Allow location access while using the app to record a GPS reading.');
        return null;
      }
      const result = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
      const value = `${result.coords.latitude.toFixed(6)}, ${result.coords.longitude.toFixed(6)}`;
      return value;
    } catch (_error) {
      Alert.alert('GPS unavailable', 'Enable location services on your Android phone and try again.');
      return null;
    }
  }

  async function pickPhoto(source: 'camera' | 'gallery') {
    try {
      if (source === 'camera') {
        const permission = await ImagePicker.requestCameraPermissionsAsync();
        if (permission.status !== 'granted') {
          Alert.alert('Camera permission needed', 'Please allow camera access to take a store photo.');
          return;
        }
      }
      const result = source === 'camera'
        ? await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.7 })
        : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.7 });
      if (!result.canceled && result.assets.length > 0) {
        setPhotoUri(result.assets[0].uri);
      }
    } catch (_error) {
      Alert.alert('Photo unavailable', 'Try again on a physical Android phone.');
    }
  }

  async function saveStoreVisit() {
    if (!storeName.trim()) {
      Alert.alert('Store name required', 'Enter the name of the store you visited.');
      return;
    }
    if (!photoUri) {
      Alert.alert('Store photo required', 'Take or select a store photo first.');
      return;
    }
    const location = await readLocation();
    if (!location) return;
    setVisits(previous => [{ id: Date.now(), store: storeName.trim(), time: now(), location, imageUri: photoUri }, ...previous]);
    setStoreName('');
    setPhotoUri(null);
    Alert.alert('Demo visit saved', 'This visit is stored in temporary app memory, not uploaded to a server.');
  }

  function postNotice() {
    if (role !== 'admin' || !noticeText.trim()) return;
    setNotices(previous => [{ id: Date.now(), title: noticeText.trim(), createdAt: now() }, ...previous]);
    setNoticeText('');
  }

  function createGroup() {
    if (role !== 'admin' || !groupName.trim()) return;
    const room: Room = { id: `group-${Date.now()}`, name: groupName.trim(), kind: 'group' };
    setRooms(previous => [...previous, room]);
    setRoomId(room.id);
    setGroupName('');
  }

  function sendMessage() {
    if (!messageText.trim()) return;
    setMessages(previous => [...previous, { id: Date.now(), roomId, from: currentPerson, text: messageText.trim(), time: now() }]);
    setMessageText('');
  }

  const tabs: Tab[] = role === 'admin'
    ? ['Home', 'Attendance', 'Live Tracking', 'Visits', 'Notices', 'Chat', 'Admin']
    : ['Home', 'Attendance', 'Visits', 'Notices', 'Chat'];
  const selectedRoom = rooms.find(room => room.id === roomId);
  const roomMessages = messages.filter(message => message.roomId === roomId);

  function renderTabContent() {
    if (tab === 'Home') {
      return (
        <>
          <Panel title="Today's overview">
            <Text style={styles.bodyText}>Hello, {currentPerson}.</Text>
            <Text style={styles.muted}>Store visits, notices and chat are local demos.</Text>
            <View style={styles.statRow}>
              <View style={styles.stat}><Text style={styles.statNumber}>{visits.length}</Text><Text style={styles.statLabel}>Store visits</Text></View>
              <View style={styles.stat}><Text style={styles.statNumber}>{notices.length}</Text><Text style={styles.statLabel}>Notices</Text></View>
            </View>
          </Panel>
          <Panel title="Quick actions">
            <ActionButton label={role === 'admin' ? 'View company attendance' : 'Open my attendance'} onPress={() => setTab('Attendance')} />
            <ActionButton label="Record a store visit" secondary onPress={() => setTab('Visits')} />
            <ActionButton label="Open messages" secondary onPress={() => setTab('Chat')} />
          </Panel>
          <Panel title="Coming in the next phases">
            <Text style={styles.bodyText}>Cloud visit reports, live admin map, private/group messaging, push notices and voice/video calls.</Text>
            <Text style={styles.muted}>Calls and background employee tracking are NOT enabled in this starter.</Text>
          </Panel>
        </>
      );
    }

    if (tab === 'Attendance') {
      return role === 'admin' ? <CompanyAttendance profile={profile} /> : <EmployeeAttendance profile={profile} onCheckout={tracking.stop} />;
    }

    if (tab === 'Live Tracking' && role === 'admin') {
      return <LiveTracking key={profile.companyId} companyId={profile.companyId} />;
    }

    if (tab === 'Visits') {
      return (
        <>
          <Panel title="New store visit">
            <Text style={styles.muted}>Take a photo while visiting the store, then save the visit with GPS.</Text>
            <TextInput value={storeName} onChangeText={setStoreName} placeholder="Store name (e.g. City Mart)" placeholderTextColor="#8b98a8" style={styles.input} />
            <ActionButton label="Take store photo" onPress={() => { void pickPhoto('camera'); }} />
            <ActionButton label="Choose photo from gallery" secondary onPress={() => { void pickPhoto('gallery'); }} />
            {photoUri && <Image source={{ uri: photoUri }} style={styles.preview} resizeMode="cover" />}
            <ActionButton label="Save demo visit with GPS" onPress={() => { void saveStoreVisit(); }} />
          </Panel>
          <Panel title={`My store visits (${visits.length})`}>
            {visits.length === 0 && <Text style={styles.muted}>No visits recorded yet.</Text>}
            {visits.map(item => (
              <View key={item.id} style={styles.listItem}>
                <Image source={{ uri: item.imageUri }} style={styles.visitThumbnail} resizeMode="cover" />
                <Text style={styles.listTitle}>{item.store}</Text>
                <Text style={styles.muted}>{item.time}</Text>
                <Text style={styles.detail}>GPS: {item.location}</Text>
              </View>
            ))}
          </Panel>
        </>
      );
    }

    if (tab === 'Notices') {
      return (
        <>
          {role === 'admin' && (
            <Panel title="Post a notice (demo admin)">
              <TextInput value={noticeText} onChangeText={setNoticeText} placeholder="Write an announcement" placeholderTextColor="#8b98a8" style={[styles.input, styles.multiline]} multiline />
              <ActionButton label="Publish demo notice" onPress={postNotice} />
            </Panel>
          )}
          <Panel title="Company notices">
            {notices.map(notice => (
              <View key={notice.id} style={styles.listItem}>
                <Text style={styles.listTitle}>{notice.title}</Text>
                <Text style={styles.muted}>{notice.createdAt}</Text>
              </View>
            ))}
          </Panel>
        </>
      );
    }

    if (tab === 'Chat') {
      return (
        <>
          {role === 'admin' && (
            <Panel title="Create a group (demo admin)">
              <TextInput value={groupName} onChangeText={setGroupName} placeholder="New group name" placeholderTextColor="#8b98a8" style={styles.input} />
              <ActionButton label="Create demo group" onPress={createGroup} />
            </Panel>
          )}
          <Panel title="Conversations">
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.roomTabs}>
              {rooms.map(room => (
                <Pressable key={room.id} onPress={() => setRoomId(room.id)} style={[styles.roomChip, roomId === room.id && styles.roomChipSelected]}>
                  <Text style={[styles.roomChipText, roomId === room.id && styles.roomChipTextSelected]}>{room.kind === 'group' ? '# ' : '@ '}{room.name}</Text>
                </Pressable>
              ))}
            </ScrollView>
            <Text style={styles.detail}>Open: {selectedRoom?.name ?? 'Conversation'}</Text>
            {roomMessages.length === 0 && <Text style={styles.muted}>No messages yet in this demo conversation.</Text>}
            {roomMessages.map(message => (
              <View key={message.id} style={styles.messageBubble}>
                <Text style={styles.messageSender}>{message.from}</Text>
                <Text style={styles.bodyText}>{message.text}</Text>
                <Text style={styles.muted}>{message.time}</Text>
              </View>
            ))}
            <TextInput value={messageText} onChangeText={setMessageText} placeholder="Type a demo message" placeholderTextColor="#8b98a8" style={styles.input} />
            <ActionButton label="Send demo message" onPress={sendMessage} />
            <Text style={styles.muted}>These messages are not sent to other devices. Firebase integration comes later.</Text>
          </Panel>
        </>
      );
    }

    return (
      <>
        <EmployeeManagement profile={profile} />
        <Panel title="Attendance dashboard">
          <ActionButton label="View company attendance" onPress={() => setTab('Attendance')} />
        </Panel>
        <Panel title="Live map preview (demo only)">
          <Text style={styles.bodyText}>Employee overview</Text>
          <Text style={styles.muted}>These are placeholder employees, not real tracked people.</Text>
          {['Amina — Sample field representative', 'Rafi — Sample sales representative', 'Nabil — Sample supervisor'].map(person => (
            <View style={styles.listItem} key={person}><Text style={styles.listTitle}>{person}</Text></View>
          ))}
        </Panel>
        <Panel title="Local demo activity">
          <Text style={styles.bodyText}>Visit reports: {visits.length}</Text>
          <Text style={styles.bodyText}>Notices: {notices.length}</Text>
          <Text style={styles.muted}>Visit reports and notices in this panel use local demo data.</Text>
        </Panel>
      </>
    );
  }

  return (
    <SafeAreaView style={styles.safe}>
      <StatusBar barStyle="light-content" />
      <View style={styles.header}>
        <Text style={styles.brand}>FIELDTRACK</Text>
        <Text style={styles.headerCaption}>Company field team management</Text>
        <View style={styles.roleRow}>
          <Text style={styles.demoTag}>VISITS, NOTICES &amp; CHAT: DEMO</Text>
          <Pressable onPress={() => { tracking.stop(); logout(); }} style={styles.roleButton}><Text style={styles.roleButtonText}>{role} · Sign out</Text></Pressable>
        </View>
        {role === 'employee' && tracking.enabled &&
          <Text accessibilityLiveRegion="polite" style={styles.headerCaption}>{tracking.message}</Text>}
      </View>
      <View style={styles.tabBar}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tabBarContent}>
          {tabs.map(item => (
            <Pressable key={item} onPress={() => setTab(item)} style={[styles.tab, tab === item && styles.activeTab]}>
              <Text style={[styles.tabText, tab === item && styles.activeTabText]}>{item}</Text>
            </Pressable>
          ))}
        </ScrollView>
      </View>
      <ScrollView style={styles.main} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {role === 'employee' && <Panel title="Location sharing">
          {!tracking.enabled && <Text style={styles.bodyText}>{tracking.message}</Text>}
          {(!tracking.enabled || tab === 'Attendance') &&
            <Text style={styles.muted}>{tracking.backgroundOn
              ? 'Company admins can see your latest location during this shift while Android background sharing is enabled.'
              : 'Company admins can see your latest location while FieldTrack is open during your shift.'}</Text>}
          <ActionButton secondary label={tracking.enabled ? 'Stop live sharing' : 'Allow live sharing for this shift'}
            onPress={tracking.enabled ? tracking.stop : tracking.enable} />
          {tracking.canEnableBackground && <ActionButton secondary disabled={tracking.backgroundBusy}
            label="Allow background sharing for this shift"
            onPress={() => Alert.alert(
              'Share location in the background?',
              'During this shift, FieldTrack can send your approximate location to company admins while the screen is off or another app is open. Android will show a persistent notification. In Android settings, select Allow all the time. You can stop sharing here or by checking out.',
              [{ text: 'Cancel', style: 'cancel' }, { text: 'Continue to permissions', onPress: () => { void tracking.enableBackground(); } }],
            )} />}
          {!!tracking.backgroundError && <Text accessibilityRole="alert" style={styles.muted}>{tracking.backgroundError}</Text>}
        </Panel>}
        <Text style={styles.pageTitle}>{tab}</Text>
        {renderTabContent()}
        <Text style={styles.footer}>FieldTrack · Firebase login and attendance · Foreground GPS</Text>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#f2f5fa' },
  header: { backgroundColor: '#0e1932', paddingHorizontal: 20, paddingTop: 20, paddingBottom: 18 },
  brand: { fontSize: 26, color: '#ffffff', fontWeight: '900', letterSpacing: 2 },
  headerCaption: { color: '#bdc9e4', marginTop: 3, fontSize: 13 },
  roleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 16 },
  demoTag: { color: '#ffe2a1', backgroundColor: '#4c381c', fontWeight: '800', fontSize: 10, paddingHorizontal: 9, paddingVertical: 6, borderRadius: 6, overflow: 'hidden' },
  roleButton: { borderColor: '#8394b7', borderWidth: 1, borderRadius: 9, paddingVertical: 8, paddingHorizontal: 11 },
  roleButtonText: { color: '#ffffff', fontSize: 12, fontWeight: '700' },
  tabBar: { backgroundColor: '#ffffff', borderBottomWidth: 1, borderBottomColor: '#e5eaf2' },
  tabBarContent: { paddingHorizontal: 10 },
  tab: { paddingVertical: 14, paddingHorizontal: 13, marginHorizontal: 2 },
  activeTab: { borderBottomWidth: 3, borderBottomColor: '#2767de' },
  tabText: { color: '#64748b', fontWeight: '600' },
  activeTabText: { color: '#2057c4' },
  main: { flex: 1 },
  content: { padding: 16, paddingBottom: 40 },
  pageTitle: { color: '#0e1932', fontSize: 24, fontWeight: '800', marginBottom: 12 },
  panel: { padding: 16, backgroundColor: '#ffffff', borderRadius: 16, marginBottom: 14, borderWidth: 1, borderColor: '#e6ecf4' },
  panelTitle: { color: '#0e1932', fontSize: 17, fontWeight: '800', marginBottom: 12 },
  bodyText: { color: '#27364b', fontSize: 14, lineHeight: 22, marginBottom: 8 },
  muted: { color: '#75849a', fontSize: 12, lineHeight: 19, marginBottom: 8 },
  statRow: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 8 },
  stat: { flex: 1, alignItems: 'center', backgroundColor: '#f4f7fc', marginHorizontal: 3, paddingVertical: 13, borderRadius: 10 },
  statNumber: { color: '#0e1932', fontSize: 22, fontWeight: '900' },
  statLabel: { color: '#77869d', fontSize: 11, marginTop: 3 },
  button: { backgroundColor: '#2463de', borderRadius: 10, paddingHorizontal: 14, paddingVertical: 13, alignItems: 'center', marginTop: 9 },
  buttonSecondary: { backgroundColor: '#ecf3ff', borderWidth: 1, borderColor: '#ccdffb' },
  buttonDisabled: { opacity: 0.5 },
  buttonText: { color: '#ffffff', fontWeight: '800', fontSize: 14 },
  buttonSecondaryText: { color: '#2256b6' },
  detail: { fontSize: 12, color: '#5d6e86', marginTop: 10, lineHeight: 18 },
  listItem: { borderTopWidth: 1, borderTopColor: '#e9eef5', paddingVertical: 12 },
  listTitle: { fontSize: 14, fontWeight: '700', color: '#22324b', marginBottom: 4 },
  input: { borderWidth: 1, borderColor: '#d5dfec', color: '#1b2b41', borderRadius: 10, backgroundColor: '#fbfdff', padding: 12, marginVertical: 8, minHeight: 46 },
  multiline: { minHeight: 90, textAlignVertical: 'top' },
  preview: { height: 180, width: '100%', marginTop: 12, borderRadius: 12 },
  visitThumbnail: { width: '100%', height: 150, borderRadius: 10, marginBottom: 8 },
  roomTabs: { paddingVertical: 8 },
  roomChip: { borderWidth: 1, borderColor: '#d7e0ed', paddingVertical: 8, paddingHorizontal: 11, borderRadius: 20, marginRight: 7, backgroundColor: '#f5f8fc' },
  roomChipSelected: { backgroundColor: '#1f5bd1', borderColor: '#1f5bd1' },
  roomChipText: { color: '#35445a', fontSize: 12, fontWeight: '600' },
  roomChipTextSelected: { color: '#ffffff' },
  messageBubble: { padding: 12, backgroundColor: '#f2f6fd', borderRadius: 10, marginVertical: 6 },
  messageSender: { color: '#1759c3', fontWeight: '800', marginBottom: 3, fontSize: 12 },
  footer: { color: '#8a97a9', textAlign: 'center', fontSize: 11, paddingTop: 12 },
});

