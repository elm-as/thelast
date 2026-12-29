import assert from 'node:assert/strict'
import { test } from 'node:test'
import { matchReading } from '../shared/match.ts'

const ARTICLE = 'Tout fait quelconque de l’homme, qui cause à autrui un dommage'

test('une lecture parfaite est reconnue, sans tenir compte des accents ni de la ponctuation', () => {
  const result = matchReading(ARTICLE, "tout fait quelconque de l'homme qui cause a autrui un dommage")
  assert.equal(result.found, result.total)
  assert.equal(result.segments.map((s) => s.text).join(''), ARTICLE)
})

test('un mot oublié reste non surligné, les mots ajoutés ne gênent pas', () => {
  const result = matchReading(ARTICLE, 'euh tout fait de l’homme qui cause donc à autrui un dommage')
  assert.equal(result.total - result.found, 1)
  assert.ok(result.segments.some((s) => !s.found && s.text.includes('quelconque')))
})

test('un silence ne reconnaît rien', () => {
  assert.equal(matchReading(ARTICLE, '').found, 0)
})
