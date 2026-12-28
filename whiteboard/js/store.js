// The Firestore side. Same collections and document shapes as the native apps.
import { initializeApp } from 'https://www.gstatic.com/firebasejs/13.5.0/firebase-app.js';
import {
  initializeFirestore, persistentLocalCache, persistentMultipleTabManager, connectFirestoreEmulator,
  collection, doc, setDoc, deleteDoc, getDocs, writeBatch, onSnapshot, Timestamp,
} from 'https://www.gstatic.com/firebasejs/13.5.0/firebase-firestore.js';
import { firebaseConfig } from './config.js';
import { decodeEntry, decodeMOTD, decodePerson, encodeEntry, expiredMessageDays, isDayKey, isExpired } from './core.js';

export const isLocal = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);

export function openStore() {
  if (!isLocal && !firebaseConfig) throw new Error('Firebase is not set up yet.');
  const app = initializeApp(isLocal ? { projectId: 'demo-whiteboard', apiKey: 'demo' } : firebaseConfig);
  const db = initializeFirestore(app, {
    localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
  });
  if (isLocal) connectFirestoreEmulator(db, '127.0.0.1', 8080);

  const entries = collection(db, 'entries');
  const people = collection(db, 'people');
  const motd = doc(db, 'meta', 'motd');
  const messages = collection(db, 'messages');
  const plain = data => Object.fromEntries(Object.entries(data)
    .map(([k, v]) => [k, v instanceof Timestamp ? v.toDate() : v]));
  const decodeAll = (snapshot, decode) =>
    snapshot.docs.map(d => decode(d.id, plain(d.data()))).filter(Boolean);
  // Writes are queued locally and sync when online, so nothing waits for them.
  const log = what => error => console.error(`Firestore ${what} failed`, error);

  return {
    watchEntries: handle => onSnapshot(entries, s => handle(decodeAll(s, decodeEntry)), log('entries')),
    watchPeople: handle => onSnapshot(people, s => handle(decodeAll(s, decodePerson)), log('people')),
    watchMOTD: handle => onSnapshot(motd, s => handle(decodeMOTD(s.data())), log('message')),
    setMOTD: text => { setDoc(motd, { text }).catch(log('save message')); },
    watchDayMOTDs: handle => onSnapshot(messages,
      s => handle(Object.fromEntries(s.docs.map(d => [d.id, decodeMOTD(d.data())]))), log('day messages')),
    setDayMOTD: (day, text) => {
      (text ? setDoc(doc(messages, day), { text }) : deleteDoc(doc(messages, day))).catch(log('save day message'));
    },
    save: entry => { setDoc(doc(entries, entry.id), encodeEntry(entry)).catch(log('save')); },
    remove: id => { deleteDoc(doc(entries, id)).catch(log('delete')); },
    addPerson: name => { setDoc(doc(people, crypto.randomUUID().toUpperCase()), { name }).catch(log('add person')); },
    removePerson: plan => {
      const batch = writeBatch(db);
      for (const id of plan.deleteEntryIDs) batch.delete(doc(entries, id));
      for (const { id, personIDs } of plan.updated) batch.update(doc(entries, id), { personIDs });
      batch.delete(doc(people, plan.personID));
      batch.commit().catch(log('remove person'));
    },
    async deleteExpired(today) {
      const expired = decodeAll(await getDocs(entries), decodeEntry).filter(e => isExpired(e, today));
      for (let i = 0; i < expired.length; i += 400) {
        const batch = writeBatch(db);
        for (const e of expired.slice(i, i + 400)) batch.delete(doc(entries, e.id));
        batch.commit().catch(log('delete expired'));
      }
      const days = (await getDocs(messages)).docs.map(d => d.id).filter(isDayKey);
      for (const day of expiredMessageDays(days, today)) deleteDoc(doc(messages, day)).catch(log('delete old message'));
    },
  };
}
