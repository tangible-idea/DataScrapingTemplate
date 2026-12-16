export const MODEL = 'jev-1.14.0'; // 확장의 확률 기준(0.9)을 맞춘 버전. 바꾸면 기준도 다시 확인할 것
export const VERSION = `v1:${MODEL}`; // 질문이나 분류 항목을 바꾸면 v1을 올려 저장된 결과를 버린다

export const QUESTION = {
  type: 'choice',
  instructions:
    '`merchant`에서 카드로 결제했다면 어떤 종류의 지출인가? `merchant.name`과 `merchant.industry`가 서로 다르면 `merchant.name`을 우선한다.',
  criteria: {
    payment_agent: '다른 판매자의 결제를 대신 처리하는 PG·VAN·간편결제 회사. 실제 판매처를 알 수 없음',
    meal_cafe: '음식점, 카페, 제과점, 주점',
    grocery: '편의점, 슈퍼마켓, 대형마트, 식료품점',
    office_it: '통신 요금, 소프트웨어, 호스팅, 컴퓨터, 사무용품, 인쇄',
    household: '생활용품, 화장품, 의류 등 일반 소매',
    transport: '교통카드, 버스, 택시, 철도, 주차, 주유, 통행료',
    medical: '병원, 의원, 치과, 약국',
    leisure: '게임장, 노래방, 헬스장, 영화관 등 여가 시설',
    finance: '카드사, 보험사, 은행의 수수료나 보험료',
    rent_facility: '임대료, 공유오피스, 건물 관리비',
    other: '위 항목 어디에도 해당하지 않음',
  },
};
