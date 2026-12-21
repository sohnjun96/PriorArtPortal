"""Synthetic offline example. Restricted to the portal's training fixtures."""
import json
import sys
from datetime import datetime, timezone
from pathlib import Path


def generate(folder):
    job = json.loads((folder / 'job.json').read_text(encoding='utf-8'))
    claims = json.loads((folder / 'claims.json').read_text(encoding='utf-8'))
    if job['bureau'] != '샘플' or not claims['claimSetId'].startswith('demo-'):
        raise ValueError('연습용 청구범위만 지원합니다.')
    payload = {
        'claimSetId': claims['claimSetId'], 'model': job['model'],
        'modelVersion': 'offline-sample', 'methodVersion': 'training-1',
        'searchedAt': datetime.now(timezone.utc).isoformat(timespec='seconds'),
        'overallReportMd': '# 연습용 종합 보고서\n\n가상 조명 제어 사례입니다. 실제 검색이나 외부 AI 호출은 수행하지 않았습니다.',
        'shortfallReason': '연습용 문헌 한 건으로 자동화 흐름을 확인했습니다.',
        'citations': [{
            'rank': 1, 'kind': 'npl', 'title': '[가상] 조도 감지형 조명 장치',
            'authors': '연습용 연구팀', 'publication': '조명 장치 실습 자료',
            'issue': '제1호', 'publicationDate': '2022',
            'relatedClaims': [claims['claims'][0]['number']],
            'reportMd': '## 연습용 문헌 분석\n\n조도 센서의 값을 읽어 밝기를 바꾸는 구성을 예시로 제시했습니다.',
        }],
    }
    (folder / 'result.json').write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding='utf-8')


if __name__ == '__main__':
    generate(Path(sys.argv[1]))
