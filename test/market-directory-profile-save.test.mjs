import assert from 'node:assert/strict';
import test from 'node:test';
import { applyStatus } from '../netlify/functions/market-directory.mjs';

test('an explicitly cleared storefront description stays cleared', () => {
  const result = applyStatus({ business_summary: 'Previous story' }, { payload: { business_summary: '' } });
  assert.equal(result.business_summary, '');
});
test('partial edits preserve an omitted storefront description', () => {
  const result = applyStatus({ business_summary: 'Previous story' }, { payload: { phone: '123' } });
  assert.equal(result.business_summary, 'Previous story');
});
test('reactivation clears supplied lifecycle timestamps rather than restoring old timers', () => {
  const fields = ['non_public_since', 'late_member_since', 'frozen_since', 'scheduled_for_deletion_at'];
  const host = Object.fromEntries(fields.map(field => [field, '2026-01-01T00:00:00Z']));
  const payload = Object.fromEntries(fields.map(field => [field, '']));
  const result = applyStatus(host, { payload: { ...payload, status: 'Active' } });
  for (const field of fields) assert.equal(result[field], '');
});


test('county edits persist without changing city or state', () => {
  const result = applyStatus({ city: 'Salem', state: 'OR', county_name: '' }, { payload: { county_name: ' Marion County ' } });
  assert.equal(result.county_name, 'Marion County');
  assert.equal(result.city, 'Salem');
  assert.equal(result.state, 'OR');
});
test('older clients that omit county preserve the saved county', () => {
  const result = applyStatus({ county_name: 'Marion County' }, { payload: { phone: '123' } });
  assert.equal(result.county_name, 'Marion County');
});
test('county can be explicitly cleared and legacy hosts remain compatible', () => {
  assert.equal(applyStatus({ county_name: 'Marion County' }, { payload: { county_name: '' } }).county_name, '');
  assert.equal(applyStatus({}, { payload: {} }).county_name, '');
});


test('About story and general description persist independently', () => {
  const host = { business_summary: 'General introduction', about_story: 'Our original story' };
  const storyEdit = applyStatus(host, { payload: { about_story: 'Our new story' } });
  assert.equal(storyEdit.business_summary, 'General introduction');
  assert.equal(storyEdit.about_story, 'Our new story');
  const summaryEdit = applyStatus(storyEdit, { payload: { business_summary: 'New introduction' } });
  assert.equal(summaryEdit.about_story, 'Our new story');
  assert.equal(summaryEdit.business_summary, 'New introduction');
});
test('both paragraphs can be saved together without overwriting each other', () => {
  const result = applyStatus({}, { payload: { business_summary: 'Short description', about_story: 'A longer story' } });
  assert.equal(result.business_summary, 'Short description');
  assert.equal(result.about_story, 'A longer story');
});
test('clearing About never falls back to the header paragraph', () => {
  const result = applyStatus({ business_summary: 'Keep this introduction', about_story: 'Previous story' }, { payload: { about_story: '' } });
  assert.equal(result.about_story, '');
  assert.equal(result.business_summary, 'Keep this introduction');
});
test('legacy records leave About blank and older-client writes preserve a saved story', () => {
  assert.equal(applyStatus({ business_summary: 'Existing description' }, { payload: {} }).about_story, '');
  const result = applyStatus({ about_story: 'Saved story' }, { payload: { business_summary: 'Older app edited intro' } });
  assert.equal(result.about_story, 'Saved story');
});
test('About story preserves multiple paragraphs', () => {
  const story = 'How we started.\n\nWhat we believe.\n\nWhere we are going.';
  assert.equal(applyStatus({}, { payload: { about_story: story } }).about_story, story);
});
