import { describe, expect, it } from 'vitest';
import {
  applyMeshAuthHeaders,
  attachHomeworksToSchedule,
  extractLaunchUrlFromResponse,
  extractUrlFromAdditionalMaterials,
  isBlockedRawApiUrl,
  isCdzMaterial,
  parseGradesPayload,
  parseHomeworksPayload,
  parseProfilesPayload,
  parseSchedulePayload,
} from '../../src/main/mesh/meshApiClient';
import { resolveOmniboxInput } from '../../src/shared/redact';

describe('MeshApiClient parsers & omnibox', () => {
  it('parses MESH student profile payload cleanly', () => {
    const profiles = parseProfilesPayload({
      profile: { id: 100001, type: 'student', first_name: 'Иван', last_name: 'Петров' },
      children: [
        {
          id: 200002,
          contingent_guid: 'person-guid-1',
          first_name: 'Иван',
          last_name: 'Петров',
          class_name: '9-А',
          school: { short_name: 'ГБОУ Школа № 100' },
        },
      ],
    });

    expect(profiles).toHaveLength(1);
    expect(profiles[0].studentId).toBe('200002');
    expect(profiles[0].profileId).toBe('100001');
    expect(profiles[0].personId).toBe('person-guid-1');
    expect(profiles[0].className).toBe('9-А');
    expect(profiles[0].schoolName).toBe('ГБОУ Школа № 100');
  });

  it('parses schedule and attaches homeworks to matching lessons', () => {
    const schedule = parseSchedulePayload(
      {
        activities: [
          { type: 'BREAK', begin_time: '09:15', end_time: '09:25' },
          {
            type: 'LESSON',
            number: 1,
            date: '2026-12-03',
            begin_time: '08:30',
            end_time: '09:15',
            room_number: '304',
            lesson: {
              schedule_item_id: 501,
              subject_name: 'Алгебра',
              theme: 'Квадратные уравнения',
              teacher: { last_name: 'Соколова', first_name: 'Елена' },
            },
          },
        ],
      },
      '2026-12-03'
    );

    const hwBundle = parseHomeworksPayload(
      {
        payload: [
          {
            homework_entry_id: 990001,
            date: '2026-12-03',
            subject_name: 'Алгебра',
            homework: 'Решить № 261 и пройти ЦДЗ',
            is_done: false,
            materials: [
              {
                uuid: '00000000-0000-4000-8000-000000000001',
                title: 'ЦДЗ 35. Дробно-рациональные уравнения',
                type: 'test_spec_binding',
                selected_mode: 'execute',
                action_name: 'Пройти',
                urls: [],
              },
              {
                uuid: 'pres-learn-111',
                title: 'Презентация',
                type: 'lesson_template',
                selected_mode: 'learn',
                action_name: 'Изучить',
                urls: [],
              },
            ],
          },
        ],
      },
      '2026-12-03'
    );

    const enriched = attachHomeworksToSchedule(schedule, hwBundle);
    expect(enriched).toHaveLength(1);
    expect(enriched[0].homeworkSummary).toBe('Решить № 261 и пройти ЦДЗ');
    expect(enriched[0].room).toBe('304');
    expect(enriched[0].teacher).toBe('Соколова Елена');

    expect(hwBundle.tasks).toHaveLength(1);
    expect(hwBundle.tasks[0].isCdz).toBe(true);
    expect(hwBundle.tasks[0].homeworkEntryId).toBe('990001');
    expect(hwBundle.tasks[0].materialUuid).toBe('00000000-0000-4000-8000-000000000001');
  });

  it('extracts launch URL from HTTP 302 body and additional_materials fallback', () => {
    const signedUrl =
      'https://school.mos.ru/api/launcher/v1/launch?activity_url=https%3A%2F%2Fuchebnik.mos.ru&context=ctx&registration=reg';
    expect(extractLaunchUrlFromResponse(302, null, signedUrl)).toBe(signedUrl);

    const fallback = extractUrlFromAdditionalMaterials(
      {
        additional_materials: [
          {
            material_groups: [
              {
                materials: [
                  {
                    uuid: 'mat-123',
                    urls: [
                      { type: 'view', url: 'https://uchebnik.mos.ru/view/1' },
                      { type: 'launch', url: 'https://school.mos.ru/api/launcher/v1/launch?x=1' },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
      'mat-123'
    );
    expect(fallback).toBe('https://school.mos.ru/api/launcher/v1/launch?x=1');
  });

  it('parses both flat marks and subject_marks/short grades', () => {
    const grades = parseGradesPayload({
      payload: [
        {
          subject_name: 'Физика',
          periods: [
            {
              marks: [{ id: 1, value: '5', weight: 2, point_date: '2026-12-01', comment: 'К/р' }],
            },
          ],
        },
      ],
    });

    expect(grades).toHaveLength(1);
    expect(grades[0].subject).toBe('Физика');
    expect(grades[0].value).toBe('5');
    expect(grades[0].weight).toBe(2);
  });

  it('handles CDZ classification and omnibox search queries safely', () => {
    expect(
      isCdzMaterial({
        title: 'Обучающий материал',
        materialType: 'lesson_template',
        selectedMode: 'learn',
        actionName: 'Изучить',
      })
    ).toBe(false);

    expect(resolveOmniboxInput('квадратные уравнения').normalized).toContain('https://ya.ru/search/?text=');
    expect(resolveOmniboxInput('javascript:alert(1)').ok).toBe(false);
    expect(resolveOmniboxInput('https://uchebnik.mos.ru/launcher/authenticate?code=%5BREDACTED%5D').ok).toBe(false);
    expect(extractLaunchUrlFromResponse(200, null, 'https://uchebnik.mos.ru/cms/materials/12345')).toBe('');
    expect(extractLaunchUrlFromResponse(200, null, 'https://uchebnik.mos.ru/cms/material/999')).toBe('');

    const launchUrl = 'https://uchebnik.mos.ru/cms/materials/00000000-0000-4000-8000-000000000001/launch';
    expect(isBlockedRawApiUrl(launchUrl)).toBe(false);
    expect(isBlockedRawApiUrl(`${launchUrl}?from=diary`)).toBe(false);
    expect(isBlockedRawApiUrl('https://uchebnik.mos.ru/cms/materials/12345')).toBe(true);
    expect(extractLaunchUrlFromResponse(200, null, launchUrl)).toBe(launchUrl);
  });

  it('injects MESH auth headers only for allowed endpoints and respects existing headers', () => {
    const auth = {
      token: 'tok-test-123',
      roleId: '1',
      profileId: 'prof-1',
      profileType: 'student',
    };

    const launchHeaders = applyMeshAuthHeaders(
      'https://uchebnik.mos.ru/cms/materials/00000000-0000-4000-8000-000000000001/launch',
      'GET',
      { Accept: 'text/html' },
      auth
    );
    expect(launchHeaders.Authorization).toBe('Bearer tok-test-123');
    expect(launchHeaders['Auth-Token']).toBe('tok-test-123');
    expect(launchHeaders['X-Mes-RoleId']).toBe('1');
    expect(launchHeaders['Profile-Id']).toBe('prof-1');
    expect(launchHeaders['Profile-Type']).toBe('student');

    const additionalMatHeaders = applyMeshAuthHeaders(
      'https://school.mos.ru/api/family/materials/v1/additional_materials',
      'POST',
      {},
      auth
    );
    expect(additionalMatHeaders.Authorization).toBe('Bearer tok-test-123');
    expect(additionalMatHeaders['Auth-Token']).toBe('tok-test-123');
    expect(additionalMatHeaders['X-Mes-RoleId']).toBe('1');
    expect(additionalMatHeaders['Profile-Id']).toBeUndefined();
    expect(additionalMatHeaders['Profile-Type']).toBeUndefined();

    const baseHeaders = { 'X-Custom': '1' };
    expect(
      applyMeshAuthHeaders('https://uchebnik.mos.ru/cms/materials/1/launch', 'OPTIONS', baseHeaders, auth)
    ).toBe(baseHeaders);
    expect(applyMeshAuthHeaders('https://login.mos.ru/api/foo', 'GET', baseHeaders, auth)).toBe(baseHeaders);
    expect(applyMeshAuthHeaders('https://example.com/api/bar', 'GET', baseHeaders, auth)).toBe(baseHeaders);
    expect(
      applyMeshAuthHeaders('https://school.mos.ru/api/v1/test', 'GET', baseHeaders, {
        ...auth,
        token: '',
      })
    ).toBe(baseHeaders);

    const preserved = applyMeshAuthHeaders(
      'https://uchebnik.mos.ru/api/v1/test',
      'GET',
      { authorization: 'Bearer custom-token' },
      auth
    );
    expect(preserved.authorization).toBe('Bearer custom-token');
    expect(preserved.Authorization).toBeUndefined();
    expect(preserved['Auth-Token']).toBe('tok-test-123');
  });
});
